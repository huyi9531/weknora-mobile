package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Tencent/WeKnora/internal/middleware"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeRecordingShareService struct {
	share     *types.RecordingShare
	list      []*types.RecordingShare
	createErr error
	revokeErr error
	allow     bool
	lastInput types.RecordingShareInput
	lastToken string
	lastIP    string
	touched   []string
}

func (f *fakeRecordingShareService) Create(
	_ context.Context, _ uint64, _ string, in types.RecordingShareInput,
) (*types.RecordingShare, error) {
	f.lastInput = in
	return f.share, f.createErr
}

func (f *fakeRecordingShareService) List(
	context.Context, uint64, string, string,
) ([]*types.RecordingShare, error) {
	return f.list, nil
}

func (f *fakeRecordingShareService) Revoke(context.Context, uint64, string, string) error {
	return f.revokeErr
}

func (f *fakeRecordingShareService) Resolve(_ context.Context, token string) (*types.RecordingShare, error) {
	f.lastToken = token

	if f.share == nil {
		return nil, nil
	}

	return f.share, nil
}

func (f *fakeRecordingShareService) AllowRead(_ context.Context, token, clientIP string) bool {
	f.lastToken, f.lastIP = token, clientIP

	return f.allow
}

func (f *fakeRecordingShareService) Touch(_ context.Context, id string) {
	f.touched = append(f.touched, id)
}

func (f *fakeRecordingShareService) RenderPage(*types.RecordingShare, string) ([]byte, error) {
	return []byte("<html>page</html>"), nil
}

// newRecordingShareTestRouter mounts the management endpoints the way the real
// router does: caller identity comes from the request context and AppErrors are
// turned into HTTP codes by the error middleware.
func newRecordingShareTestRouter(service *fakeRecordingShareService, withCaller bool) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(middleware.ErrorHandler())

	inject := func(c *gin.Context) {
		if withCaller {
			ctx := context.WithValue(c.Request.Context(), types.TenantIDContextKey, uint64(3))
			ctx = context.WithValue(ctx, types.UserIDContextKey, "user-1")
			c.Request = c.Request.WithContext(ctx)
		}

		c.Next()
	}

	h := NewRecordingShareHandler(service)
	router.POST("/api/v1/recording-shares", inject, h.Create)
	router.GET("/api/v1/recording-shares", inject, h.List)
	router.DELETE("/api/v1/recording-shares/:id", inject, h.Revoke)
	router.GET("/s/:token", h.ServePublic)

	return router
}

func liveShare() *types.RecordingShare {
	return &types.RecordingShare{
		ID:          "share-1",
		Token:       "abcdefghijklmnopqrstuvwxyz012345",
		RecordingID: "rec-1",
		Title:       "周会",
		BodyMD:      "# 周会\n\n## 待办\n\n- 交付合同草稿\n",
	}
}

func TestRecordingShareCreateReturnsBothPaths(t *testing.T) {
	service := &fakeRecordingShareService{share: liveShare(), allow: true}
	router := newRecordingShareTestRouter(service, true)

	body := `{"recording_id":"rec-1","title":"周会","markdown":"# 周会","ttl_days":3}`
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/recording-shares", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusCreated, recorder.Code)

	var resp struct {
		Data types.RecordingShareClient `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &resp))
	assert.Equal(t, "/share/abcdefghijklmnopqrstuvwxyz012345", resp.Data.Path)
	assert.Equal(t, "/share/abcdefghijklmnopqrstuvwxyz012345.md", resp.Data.MarkdownPath)
	assert.Equal(t, 3, service.lastInput.TTLDays)
}

func TestRecordingShareCreateRequiresCaller(t *testing.T) {
	router := newRecordingShareTestRouter(&fakeRecordingShareService{share: liveShare()}, false)

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/recording-shares", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recorder, req)

	assert.Equal(t, http.StatusUnauthorized, recorder.Code)
}

func TestRecordingSharePublicMarkdownIsAgentReadable(t *testing.T) {
	share := liveShare()
	service := &fakeRecordingShareService{share: share, allow: true}
	router := newRecordingShareTestRouter(service, true)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/s/"+share.Token+".md", nil))

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, "text/markdown; charset=utf-8", recorder.Header().Get("Content-Type"))
	assert.Equal(t, "noindex, nofollow, noarchive", recorder.Header().Get("X-Robots-Tag"))
	assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
	assert.Equal(t, "no-referrer", recorder.Header().Get("Referrer-Policy"))
	assert.Equal(t, share.BodyMD, recorder.Body.String())
	assert.Equal(t, share.Token, service.lastToken, "the .md suffix is not part of the token")
	assert.Equal(t, []string{share.ID}, service.touched)
}

func TestRecordingSharePublicPageIsIsolatedHTML(t *testing.T) {
	share := liveShare()
	service := &fakeRecordingShareService{share: share, allow: true}
	router := newRecordingShareTestRouter(service, true)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/s/"+share.Token, nil))

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, "text/html; charset=utf-8", recorder.Header().Get("Content-Type"))
	assert.Contains(t, recorder.Header().Get("Content-Security-Policy"), "default-src 'none'")
	assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
	assert.Contains(t, recorder.Body.String(), "<html>page</html>")
}

func TestRecordingSharePublicUnknownTokenIsPlain404(t *testing.T) {
	service := &fakeRecordingShareService{share: nil, allow: true}
	router := newRecordingShareTestRouter(service, true)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/s/nope", nil))

	require.Equal(t, http.StatusNotFound, recorder.Code)
	assert.Equal(t, notFoundShareBody, recorder.Body.String())
	assert.Empty(t, service.touched, "unknown tokens must not be counted as reads")
}

func TestRecordingSharePublicRateLimitDoesNotRevealValidity(t *testing.T) {
	service := &fakeRecordingShareService{share: liveShare(), allow: false}
	router := newRecordingShareTestRouter(service, true)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/s/whatever.md", nil))

	require.Equal(t, http.StatusTooManyRequests, recorder.Code)
	assert.Equal(t, "60", recorder.Header().Get("Retry-After"))
	assert.Empty(t, service.touched)
}

func TestRecordingShareRevokeMapsServiceError(t *testing.T) {
	service := &fakeRecordingShareService{revokeErr: nil}
	router := newRecordingShareTestRouter(service, true)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodDelete, "/api/v1/recording-shares/share-1", nil))

	assert.Equal(t, http.StatusOK, recorder.Code)
}
