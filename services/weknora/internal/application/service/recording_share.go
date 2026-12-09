package service

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"html/template"
	"slices"
	"strings"
	"sync"
	"time"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/logger"
	"github.com/Tencent/WeKnora/internal/ratelimit"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/google/uuid"
	"github.com/yuin/goldmark"
)

const (
	// One reader budget per (token, client) per minute. A person reloads a page a
	// handful of times; an agent fetches the Markdown once or twice. Anything
	// above this is a script, and the link is public, so it will be probed.
	recordingShareReadsPerMinute = 60
	// recordingShareTokenBytes is 192 bits of entropy in 32 URL-safe characters.
	recordingShareTokenBytes = 24
	// sharePageTimezone is how dates are shown to readers; the database stores
	// UTC and nothing user-visible should leak that.
	sharePageTimezoneOffset = 8 * 3600
	// recordingShareTouchWrites bounds the access counter to one write per minute
	// per link: the database is single-writer SQLite and a read must stay cheap.
	recordingShareTouchInterval = time.Minute
	// recordingShareTouchCacheLimit stops a probe flood from growing the local
	// throttle map without bound.
	recordingShareTouchCacheLimit = 4096
	recordingShareTouchCacheTTL   = 10 * time.Minute
)

// recordingSharePage is a single self-contained document: no external CSS, no
// scripts, inline everything. It is opened by strangers and fetched by agents,
// so it must not depend on any of our frontend assets being deployed.
const recordingSharePage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>{{.Title}}</title>
<style>
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;background:#faf9f7;color:#1b1b1c;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
main{max-width:42rem;margin:0 auto;padding:32px 20px 72px}
header{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:13px;color:#6b6b70}
.brand{font-weight:600;color:#1b1b1c}
h1{font-size:26px;line-height:1.35;margin:20px 0 8px;letter-spacing:-.01em}
article{margin-top:24px}
article h2{font-size:19px;margin:28px 0 8px}
article h3{font-size:16px;margin:22px 0 6px}
article p{margin:10px 0}
article ul,article ol{margin:10px 0;padding-left:22px}
article li{margin:4px 0}
article code{background:#f0efec;padding:1px 5px;border-radius:4px;font-size:.9em}
article pre{background:#f0efec;padding:12px;border-radius:8px;overflow:auto}
article blockquote{margin:12px 0;padding-left:14px;border-left:3px solid #dcd8d0;color:#5c5c61}
hr{border:0;border-top:1px solid #e4e1dc;margin:32px 0 16px}
footer{font-size:13px;color:#6b6b70}
footer code{background:#f0efec;padding:1px 5px;border-radius:4px}
@media (prefers-color-scheme:dark){
body{background:#191a1b;color:#ececee}
.brand{color:#ececee}
header,footer{color:#9b9ba1}
article code,article pre,footer code{background:#26282a}
article blockquote{border-left-color:#37393c;color:#b6b6bb}
hr{border-top-color:#2c2e30}
}
</style>
</head>
<body>
<main>
<header><span class="brand">果核</span><span>有效期至 {{.ExpiresAt}}</span></header>
<h1>{{.Title}}</h1>
<article>{{.Body}}</article>
<hr>
<footer>
<p>由「果核」生成 · 任何人凭此链接可读，到期自动失效。</p>
<p>纯文本版（交给 AI 阅读）：<a href="{{.MarkdownURL}}">{{.MarkdownURL}}</a></p>
</footer>
</main>
</body>
</html>
`

type recordingSharePageData struct {
	Title       string
	Body        template.HTML // rendered by goldmark, which drops raw HTML
	ExpiresAt   string
	MarkdownURL string
}

var (
	recordingSharePageTemplate = template.Must(template.New("recording-share").Parse(recordingSharePage))
	recordingShareMarkdown     = goldmark.New()
)

type recordingShareService struct {
	repo    interfaces.RecordingShareRepository
	limiter *ratelimit.Limiter

	// touchInterval is a field instead of a constant so tests can prove the
	// throttle exists without sleeping for a minute.
	touchInterval time.Duration
	touchMu       sync.Mutex
	touchedAt     map[string]time.Time
}

func NewRecordingShareService(repo interfaces.RecordingShareRepository) interfaces.RecordingShareService {
	return &recordingShareService{
		repo: repo,
		// No Redis in the Lite edition: the limiter's local fallback is the
		// whole implementation.
		limiter:       ratelimit.New(nil, "recording-share:", time.Minute, ""),
		touchInterval: recordingShareTouchInterval,
		touchedAt:     map[string]time.Time{},
	}
}

func (s *recordingShareService) Create(
	ctx context.Context, tenantID uint64, creatorID string, in types.RecordingShareInput,
) (*types.RecordingShare, error) {
	recordingID := strings.TrimSpace(in.RecordingID)
	if recordingID == "" {
		return nil, werrors.NewBadRequestError(types.RecordingShareErrMissingRecording)
	}

	body := strings.TrimSpace(in.Markdown)
	if body == "" {
		return nil, werrors.NewBadRequestError(types.RecordingShareErrEmptyBody)
	}

	if len(body) > types.RecordingShareMaxBodyBytes {
		return nil, werrors.NewBadRequestError(types.RecordingShareErrBodyTooLarge)
	}

	ttlDays := in.TTLDays
	if ttlDays == 0 {
		ttlDays = types.RecordingShareDefaultTTLDays
	}

	if !slices.Contains(types.RecordingShareAllowedTTLDays, ttlDays) {
		return nil, werrors.NewBadRequestError(types.RecordingShareErrInvalidTTL)
	}

	now := time.Now().UTC()

	// Idempotent: a second tap on "share" must hand back the live link instead of
	// minting another capability for the same content.
	existing, err := s.repo.GetActiveByRecording(ctx, tenantID, creatorID, recordingID, now)
	if err != nil {
		return nil, err
	}

	if existing != nil {
		return existing, nil
	}

	token, err := newRecordingShareToken()
	if err != nil {
		return nil, werrors.NewInternalServerError("生成分享链接失败")
	}

	share := &types.RecordingShare{
		ID:          uuid.NewString(),
		Token:       token,
		TenantID:    tenantID,
		CreatorID:   creatorID,
		RecordingID: recordingID,
		Title:       recordingShareTitle(in.Title, body),
		BodyMD:      body,
		ExpiresAt:   now.Add(time.Duration(ttlDays) * 24 * time.Hour),
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	if err := s.repo.Create(ctx, share); err != nil {
		return nil, err
	}

	return share, nil
}

// List returns at most one live share per recording. Expired and revoked rows
// are history, not something the app should offer to copy again.
func (s *recordingShareService) List(
	ctx context.Context, tenantID uint64, creatorID, recordingID string,
) ([]*types.RecordingShare, error) {
	share, err := s.repo.GetActiveByRecording(
		ctx, tenantID, creatorID, strings.TrimSpace(recordingID), time.Now().UTC(),
	)
	if err != nil {
		return nil, err
	}

	if share == nil {
		return []*types.RecordingShare{}, nil
	}

	return []*types.RecordingShare{share}, nil
}

func (s *recordingShareService) Revoke(ctx context.Context, tenantID uint64, creatorID, id string) error {
	revoked, err := s.repo.Revoke(ctx, tenantID, creatorID, strings.TrimSpace(id), time.Now().UTC())
	if err != nil {
		return err
	}

	if !revoked {
		return werrors.NewNotFoundError(types.RecordingShareErrNotFound)
	}

	return nil
}

func (s *recordingShareService) Resolve(ctx context.Context, token string) (*types.RecordingShare, error) {
	token = strings.TrimSpace(token)
	if token == "" || len(token) > 64 {
		return nil, nil
	}

	share, err := s.repo.GetByToken(ctx, token)
	if err != nil {
		return nil, err
	}

	if share == nil || !share.IsActive(time.Now().UTC()) {
		return nil, nil
	}

	return share, nil
}

func (s *recordingShareService) AllowRead(ctx context.Context, token, clientIP string) bool {
	return s.limiter.Allow(ctx, token+"|"+clientIP, recordingShareReadsPerMinute)
}

// Touch records a read. It is deliberately lossy — at most one write per minute
// per link — because the counter answers "did the agent open it", not "how many
// packets did it send".
func (s *recordingShareService) Touch(ctx context.Context, id string) {
	if strings.TrimSpace(id) == "" {
		return
	}

	now := time.Now()

	s.touchMu.Lock()

	if last, ok := s.touchedAt[id]; ok && now.Sub(last) < s.touchInterval {
		s.touchMu.Unlock()

		return
	}

	s.touchedAt[id] = now
	if len(s.touchedAt) > recordingShareTouchCacheLimit {
		for key, at := range s.touchedAt {
			if now.Sub(at) > recordingShareTouchCacheTTL {
				delete(s.touchedAt, key)
			}
		}
	}

	s.touchMu.Unlock()

	if err := s.repo.Touch(ctx, id, now.UTC()); err != nil {
		logger.Warnf(ctx, "recording share touch failed: id=%s err=%v", id, err)
	}
}

func (s *recordingShareService) RenderPage(share *types.RecordingShare, publicBase string) ([]byte, error) {
	if share == nil {
		return nil, fmt.Errorf("recording share is nil")
	}

	var body bytes.Buffer
	// The page prints the title as its own <h1>; the snapshot body starts with
	// the same "# title" line (that is what renderRecordingShareText writes).
	// Drop it here only — the .md endpoint keeps it so an agent still gets a
	// self-contained document.
	if err := recordingShareMarkdown.Convert([]byte(stripLeadingHeading(share.BodyMD)), &body); err != nil {
		return nil, fmt.Errorf("render recording share markdown: %w", err)
	}

	var out bytes.Buffer
	data := recordingSharePageData{
		Title:     recordingShareTitle(share.Title, share.BodyMD),
		ExpiresAt: shareFormatTime(share.ExpiresAt),
		// goldmark's default renderer drops raw HTML unless unsafe mode is on, so
		// the only thing reaching this cast is generated markup.
		Body:        template.HTML(body.String()), //nolint:gosec // goldmark output with raw HTML disabled
		MarkdownURL: strings.TrimRight(publicBase, "/") + share.MarkdownPath(),
	}

	if err := recordingSharePageTemplate.Execute(&out, data); err != nil {
		return nil, fmt.Errorf("render recording share page: %w", err)
	}

	return out.Bytes(), nil
}

// stripLeadingHeading removes the first "# ..." line of the body (blank lines
// above it are kept out of the way too), which would otherwise duplicate the
// page title.
func stripLeadingHeading(body string) string {
	lines := strings.Split(body, "\n")
	index := 0

	for ; index < len(lines); index++ {
		if strings.TrimSpace(lines[index]) != "" {
			break
		}
	}

	if index < len(lines) && strings.HasPrefix(strings.TrimSpace(lines[index]), "# ") {
		lines = append(lines[:index], lines[index+1:]...)
		// The heading is always followed by a blank line; drop it so the page
		// does not open with an empty paragraph.
		if index < len(lines) && strings.TrimSpace(lines[index]) == "" {
			lines = append(lines[:index], lines[index+1:]...)
		}
	}

	return strings.Join(lines, "\n")
}

func newRecordingShareToken() (string, error) {
	buf := make([]byte, recordingShareTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("read random token bytes: %w", err)
	}

	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// recordingShareTitle falls back to the document's first heading so a link never
// opens with an empty <h1>.
func recordingShareTitle(title, body string) string {
	title = strings.TrimSpace(title)
	if title == "" {
		for _, line := range strings.Split(body, "\n") {
			line = strings.TrimSpace(strings.TrimLeft(line, "#"))
			if line != "" {
				title = line

				break
			}
		}
	}

	if title == "" {
		title = "录音纪要"
	}

	return truncateRunes(title, types.RecordingShareMaxTitleRunes)
}

func shareFormatTime(value time.Time) string {
	return value.In(time.FixedZone("CST", sharePageTimezoneOffset)).Format("2006-01-02 15:04")
}
