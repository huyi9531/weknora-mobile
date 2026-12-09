package service

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeRecordingShareRepo struct {
	mu          sync.Mutex
	rows        map[string]*types.RecordingShare
	createCalls int
	touchCalls  int
}

func newFakeRecordingShareRepo() *fakeRecordingShareRepo {
	return &fakeRecordingShareRepo{rows: map[string]*types.RecordingShare{}}
}

func (f *fakeRecordingShareRepo) Create(_ context.Context, share *types.RecordingShare) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.createCalls++
	f.rows[share.Token] = share

	return nil
}

func (f *fakeRecordingShareRepo) GetByToken(_ context.Context, token string) (*types.RecordingShare, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.rows[token], nil
}

func (f *fakeRecordingShareRepo) GetActiveByRecording(
	_ context.Context, tenantID uint64, creatorID, recordingID string, now time.Time,
) (*types.RecordingShare, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	for _, row := range f.rows {
		if row.TenantID == tenantID && row.CreatorID == creatorID &&
			row.RecordingID == recordingID && row.IsActive(now) {
			return row, nil
		}
	}

	return nil, nil
}

func (f *fakeRecordingShareRepo) Revoke(
	_ context.Context, tenantID uint64, creatorID, id string, now time.Time,
) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	for _, row := range f.rows {
		if row.ID == id && row.TenantID == tenantID && row.CreatorID == creatorID {
			row.RevokedAt = &now

			return true, nil
		}
	}

	return false, nil
}

func (f *fakeRecordingShareRepo) Touch(_ context.Context, id string, now time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.touchCalls++

	for _, row := range f.rows {
		if row.ID == id {
			row.AccessCount++
			row.LastAccessedAt = &now
		}
	}

	return nil
}

func requireShareAppError(t *testing.T, err error, wantMessage string) {
	t.Helper()

	appErr, ok := werrors.IsAppError(err)
	require.True(t, ok, "want an AppError, got %v", err)
	assert.Equal(t, wantMessage, appErr.Message)
}

func validShareInput() types.RecordingShareInput {
	return types.RecordingShareInput{
		RecordingID: "rec-1",
		Title:       "周会",
		Markdown:    "# 周会\n\n## 待办\n\n- 交付合同草稿\n",
		TTLDays:     7,
	}
}

func TestRecordingShareCreateRejectsInvalidInput(t *testing.T) {
	cases := []struct {
		name    string
		mutate  func(*types.RecordingShareInput)
		wantMsg string
	}{
		{"missing recording", func(in *types.RecordingShareInput) { in.RecordingID = "  " }, types.RecordingShareErrMissingRecording},
		{"blank body", func(in *types.RecordingShareInput) { in.Markdown = " \n\t " }, types.RecordingShareErrEmptyBody},
		{"body too large", func(in *types.RecordingShareInput) {
			in.Markdown = strings.Repeat("a", types.RecordingShareMaxBodyBytes+1)
		}, types.RecordingShareErrBodyTooLarge},
		{"ttl not offered", func(in *types.RecordingShareInput) { in.TTLDays = 30 }, types.RecordingShareErrInvalidTTL},
		{"ttl zero (must use default, not reject)", nil, ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := newFakeRecordingShareRepo()
			svc := NewRecordingShareService(repo)
			in := validShareInput()

			if tc.mutate != nil {
				tc.mutate(&in)
			}

			if tc.wantMsg == "" {
				_, err := svc.Create(context.Background(), 1, "user-1", in)
				require.NoError(t, err)

				return
			}

			_, err := svc.Create(context.Background(), 1, "user-1", in)
			requireShareAppError(t, err, tc.wantMsg)
			assert.Zero(t, repo.createCalls, "invalid input must not reach the repository")
		})
	}
}

func TestRecordingShareCreateDefaultsToSevenDays(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)
	in := validShareInput()
	in.TTLDays = 0

	share, err := svc.Create(context.Background(), 1, "user-1", in)
	require.NoError(t, err)

	remaining := time.Until(share.ExpiresAt)
	assert.Greater(t, remaining, 6*24*time.Hour)
	assert.LessOrEqual(t, remaining, 7*24*time.Hour)
	assert.Len(t, share.Token, 32, "24 random bytes in base64url")
	assert.Equal(t, "/share/"+share.Token, share.Path())
	assert.Equal(t, "/share/"+share.Token+".md", share.MarkdownPath())
}

func TestRecordingShareCreateIsIdempotentPerRecording(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)

	first, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)
	second, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)

	assert.Equal(t, first.ID, second.ID, "tapping share twice must not mint a second capability")
	assert.Equal(t, 1, repo.createCalls)
}

func TestRecordingShareCreateMintsSeparateTokensPerRecording(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)

	first, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)
	in := validShareInput()
	in.RecordingID = "rec-2"

	second, err := svc.Create(context.Background(), 1, "user-1", in)
	require.NoError(t, err)

	assert.NotEqual(t, first.Token, second.Token)
}

func TestRecordingShareResolveHidesRevokedExpiredAndUnknown(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)
	now := time.Now()

	revoked := &types.RecordingShare{ID: "s1", Token: "tok-revoked", ExpiresAt: now.Add(time.Hour)}
	revoked.RevokedAt = &now
	expired := &types.RecordingShare{ID: "s2", Token: "tok-expired", ExpiresAt: now.Add(-time.Minute)}
	live := &types.RecordingShare{ID: "s3", Token: "tok-live", ExpiresAt: now.Add(time.Hour)}

	for _, row := range []*types.RecordingShare{revoked, expired, live} {
		require.NoError(t, repo.Create(context.Background(), row))
	}

	for _, token := range []string{"tok-revoked", "tok-expired", "tok-unknown", ""} {
		got, err := svc.Resolve(context.Background(), token)
		require.NoError(t, err, token)
		assert.Nil(t, got, "token %q must resolve to nothing", token)
	}

	got, err := svc.Resolve(context.Background(), "tok-live")
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, "s3", got.ID)
}

func TestRecordingShareRevokeIsOwnerScoped(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)

	share, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)

	// Another user in the same tenant must not be able to revoke it, and the
	// failure must look exactly like an unknown id.
	requireShareAppError(t,
		svc.Revoke(context.Background(), 1, "user-2", share.ID),
		types.RecordingShareErrNotFound)

	live, err := svc.Resolve(context.Background(), share.Token)
	require.NoError(t, err)
	require.NotNil(t, live, "a rejected revoke must not touch the link")

	require.NoError(t, svc.Revoke(context.Background(), 1, "user-1", share.ID))

	gone, err := svc.Resolve(context.Background(), share.Token)
	require.NoError(t, err)
	assert.Nil(t, gone)
}

func TestRecordingShareListIsOwnerScoped(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)

	_, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)

	mine, err := svc.List(context.Background(), 1, "user-1", "rec-1")
	require.NoError(t, err)
	require.Len(t, mine, 1)

	other, err := svc.List(context.Background(), 1, "user-2", "rec-1")
	require.NoError(t, err)
	assert.Empty(t, other)
}

func TestRecordingShareTouchIsThrottled(t *testing.T) {
	repo := newFakeRecordingShareRepo()
	svc := NewRecordingShareService(repo)
	share, err := svc.Create(context.Background(), 1, "user-1", validShareInput())
	require.NoError(t, err)

	// An agent retries the same URL; the counter must not become a write per
	// request on a single-writer SQLite database.
	for range 10 {
		svc.Touch(context.Background(), share.ID)
	}

	assert.Equal(t, 1, repo.touchCalls)

	internal := svc.(*recordingShareService)
	internal.touchInterval = 0

	for range 3 {
		svc.Touch(context.Background(), share.ID)
	}

	assert.Equal(t, 4, repo.touchCalls)
}

func TestRecordingShareAllowReadHasBudget(t *testing.T) {
	svc := NewRecordingShareService(newFakeRecordingShareRepo())

	allowed := 0

	for range 60 {
		if svc.AllowRead(context.Background(), "tok", "203.0.113.7") {
			allowed++
		}
	}

	assert.Equal(t, 60, allowed)
	assert.False(t, svc.AllowRead(context.Background(), "tok", "203.0.113.7"), "61st read in the window must be refused")
	assert.True(t, svc.AllowRead(context.Background(), "tok", "203.0.113.8"), "budget is per client")
}

// The page prints the share title as its own <h1>; the snapshot body starts
// with the same "# title" line, so rendering both would show it twice.
func TestRecordingSharePageDoesNotRepeatTheTitle(t *testing.T) {
	svc := NewRecordingShareService(newFakeRecordingShareRepo())

	share := &types.RecordingShare{
		Token:     "tok",
		Title:     "周会",
		BodyMD:    "# 周会\n\n## 待办\n\n- 交付合同草稿\n",
		ExpiresAt: time.Now().Add(24 * time.Hour),
	}

	page, err := svc.RenderPage(share, "https://mh.example.test")
	require.NoError(t, err)
	html := string(page)

	assert.Equal(t, 1, strings.Count(html, "<h1"), "the title must appear once, in the page header")
	assert.Contains(t, html, "<h1>周会</h1>")
	assert.Contains(t, html, "<h2>待办</h2>", "the rest of the body still renders")
}

// The Markdown endpoint is what an agent reads: it must keep its own heading.
func TestRecordingShareBodyKeepsItsHeadingForAgents(t *testing.T) {
	body := "# 周会\n\n## 待办\n\n- 交付合同草稿\n"

	assert.Equal(t, "## 待办\n\n- 交付合同草稿\n", stripLeadingHeading(body))
	assert.Equal(t, "## 只有二级标题\n", stripLeadingHeading("## 只有二级标题\n"))
}

func TestRecordingSharePageRendersMarkdownAndEscapesTitle(t *testing.T) {
	svc := NewRecordingShareService(newFakeRecordingShareRepo())
	now := time.Now()

	share := &types.RecordingShare{
		Token:     "tok",
		Title:     `<script>alert("x")</script>`,
		BodyMD:    "## 待办\n\n- 交付合同草稿\n\n<script>alert(1)</script>",
		ExpiresAt: now.Add(24 * time.Hour),
	}

	page, err := svc.RenderPage(share, "https://mh.example.test")
	require.NoError(t, err)
	html := string(page)

	assert.Contains(t, html, "&lt;script&gt;alert(&#34;x&#34;)&lt;/script&gt;", "title is escaped")
	assert.NotContains(t, html, `<script>alert(1)</script>`, "raw HTML in the body must not be passed through")
	assert.Contains(t, html, "<h2>待办</h2>")
	assert.Contains(t, html, "交付合同草稿")
	assert.Contains(t, html, "https://mh.example.test/share/tok.md", "the .md link is absolute and stays off the API prefix")
	assert.Contains(t, html, "noindex", "the page carries its own robots policy too")
	assert.Contains(t, html, "任何人凭此链接可读")
}
