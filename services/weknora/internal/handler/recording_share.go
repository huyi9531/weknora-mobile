package handler

import (
	"net/http"
	"strings"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/gin-gonic/gin"
)

// notFoundShareBody is the single response for "unknown token", "revoked" and
// "expired". They must be indistinguishable: the public surface is enumerable by
// definition, so it may not confirm that a token used to be valid.
const notFoundShareBody = "链接不存在或已失效\n"

// RecordingShareHandler serves both sides of a share link:
//
//   - authenticated management (create / list / revoke) under /api/v1, where the
//     caller's identity comes from the session;
//   - the anonymous public read under /s/<token>, where the token *is* the
//     credential and no session is involved.
type RecordingShareHandler struct {
	service interfaces.RecordingShareService
}

func NewRecordingShareHandler(service interfaces.RecordingShareService) *RecordingShareHandler {
	return &RecordingShareHandler{service: service}
}

// recordingShareResponse documents the shape of a created share. The catalog
// built from this spec needs every field it may hand to an agent tagged with
// x-agent, which is why the client payload carries those tags too.
type recordingShareResponse struct {
	Success bool                        `json:"success"`
	Data    *types.RecordingShareClient `json:"data" extensions:"x-agent"`
}

type recordingShareListResponse struct {
	Success bool                          `json:"success"`
	Data    []*types.RecordingShareClient `json:"data" extensions:"x-agent"`
}

type recordingShareRevokeResponse struct {
	Success bool `json:"success" extensions:"x-agent"`
}

type recordingShareRequest struct {
	RecordingID string `json:"recording_id"`
	Title       string `json:"title"`
	Markdown    string `json:"markdown"`
	TTLDays     int    `json:"ttl_days"`
}

// CreateRecordingShare godoc
// @Summary      创建录音分享链接
// @Description  把一条录音的纪要快照成一个公网只读链接。同一条录音重复调用返回同一条链接。链接默认 7 天有效，可选 1/3/7 天，创建者随时可撤销。
// @Tags         Recording
// @Accept       json
// @Produce      json
// @Param        body  body      handler.recordingShareRequest  true  "快照内容"
// @Success      201   {object}  recordingShareResponse         "分享链接"
// @Failure      400   {object}  map[string]interface{}          "内容为空或有效期不合法"
// @Security     Bearer
// @Router       /recording-shares [post]
func (h *RecordingShareHandler) Create(c *gin.Context) {
	ctx := c.Request.Context()

	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	var body recordingShareRequest
	if bindErr := c.ShouldBindJSON(&body); bindErr != nil {
		_ = c.Error(werrors.NewBadRequestError("invalid recording share request"))

		return
	}

	share, err := h.service.Create(ctx, tenantID, creatorID, types.RecordingShareInput{
		RecordingID: body.RecordingID,
		Title:       body.Title,
		Markdown:    body.Markdown,
		TTLDays:     body.TTLDays,
	})
	if err != nil {
		_ = c.Error(err)

		return
	}

	c.JSON(http.StatusCreated, gin.H{"success": true, "data": share.ToClient()})
}

// ListRecordingShares godoc
// @Summary      查询录音的分享链接
// @Description  返回当前用户为这条录音创建的有效链接（0 或 1 条），已撤销或已过期的链接不返回。
// @Tags         Recording
// @Produce      json
// @Param        recording_id  query     string  true  "录音 ID"
// @Success      200           {object}  recordingShareListResponse  "链接列表"
// @Security     Bearer
// @Router       /recording-shares [get]
func (h *RecordingShareHandler) List(c *gin.Context) {
	ctx := c.Request.Context()

	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	shares, err := h.service.List(ctx, tenantID, creatorID, c.Query("recording_id"))
	if err != nil {
		_ = c.Error(err)

		return
	}

	data := make([]*types.RecordingShareClient, 0, len(shares))
	for _, share := range shares {
		data = append(data, share.ToClient())
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

// RevokeRecordingShare godoc
// @Summary      撤销录音分享链接
// @Description  立即让链接失效。只有创建者本人可以撤销，别人的链接按不存在处理。
// @Tags         Recording
// @Produce      json
// @Param        id  path      string  true  "分享链接 ID"
// @Success      200  {object}  recordingShareRevokeResponse  "已撤销"
// @Failure      404  {object}  map[string]interface{}    "链接不存在或不属于当前用户"
// @Security     Bearer
// @Router       /recording-shares/{id} [delete]
func (h *RecordingShareHandler) Revoke(c *gin.Context) {
	ctx := c.Request.Context()

	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	if err := h.service.Revoke(ctx, tenantID, creatorID, c.Param("id")); err != nil {
		_ = c.Error(err)

		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// ServePublic is the only unauthenticated route this feature adds. The token in
// the path is the whole credential, so the handler never reads identity from the
// request and never trusts anything but the resolved row.
//
// One route serves both shapes: /s/<token> for people, /s/<token>.md for agents.
// The .md suffix is stripped here rather than routable through gin, because a
// wildcard segment cannot carry a static suffix.
func (h *RecordingShareHandler) ServePublic(c *gin.Context) {
	token := strings.TrimSpace(c.Param("token"))

	wantMarkdown := strings.HasSuffix(token, ".md")
	if wantMarkdown {
		token = strings.TrimSuffix(token, ".md")
	}

	if token == "" || len(token) > 64 {
		writeRecordingShareNotFound(c)

		return
	}

	ctx := c.Request.Context()

	// Rate limiting runs before resolution so a probe of unknown tokens costs the
	// same budget as a probe of valid ones — the response cannot be used to tell
	// the two apart.
	if !h.service.AllowRead(ctx, token, c.ClientIP()) {
		c.Header("Retry-After", "60")
		c.String(http.StatusTooManyRequests, "请求过于频繁，请稍后再试\n")

		return
	}

	share, err := h.service.Resolve(ctx, token)
	if err != nil {
		_ = c.Error(err)

		return
	}

	if share == nil {
		writeRecordingShareNotFound(c)

		return
	}

	h.service.Touch(ctx, share.ID)

	c.Header("X-Robots-Tag", "noindex, nofollow, noarchive")
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")

	if wantMarkdown {
		c.Data(http.StatusOK, "text/markdown; charset=utf-8", []byte(share.BodyMD))

		return
	}

	page, err := h.service.RenderPage(share, recordingSharePublicBase(c))
	if err != nil {
		_ = c.Error(err)

		return
	}

	// The page is untrusted input rendered by strangers: no scripts, no framing,
	// no external requests. Inline style is the only thing it is allowed to load.
	c.Header("Content-Security-Policy",
		"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	c.Data(http.StatusOK, "text/html; charset=utf-8", page)
}

// recordingSharePublicBase is the scheme+host the reader actually used, so the
// page can print an absolute .md URL. nginx forwards the original Host and sets
// X-Forwarded-Proto; the path prefix is not part of it on purpose — the share
// route lives at the origin root (/share/...), never under the API's mount.
func recordingSharePublicBase(c *gin.Context) string {
	scheme := strings.TrimSpace(c.GetHeader("X-Forwarded-Proto"))

	if scheme == "" {
		scheme = "http"

		if c.Request.TLS != nil {
			scheme = "https"
		}
	}

	return scheme + "://" + c.Request.Host
}

func writeRecordingShareNotFound(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("X-Robots-Tag", "noindex, nofollow, noarchive")
	c.String(http.StatusNotFound, notFoundShareBody)
}
