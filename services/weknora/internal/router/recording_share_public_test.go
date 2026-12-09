package router

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Tencent/WeKnora/internal/config"
	"github.com/Tencent/WeKnora/internal/handler"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type stubRecordingShareService struct{ share *types.RecordingShare }

func (s stubRecordingShareService) Create(
	context.Context, uint64, string, types.RecordingShareInput,
) (*types.RecordingShare, error) {
	return s.share, nil
}

func (s stubRecordingShareService) List(
	context.Context, uint64, string, string,
) ([]*types.RecordingShare, error) {
	return nil, nil
}

func (s stubRecordingShareService) Revoke(context.Context, uint64, string, string) error { return nil }

func (s stubRecordingShareService) Resolve(context.Context, string) (*types.RecordingShare, error) {
	return s.share, nil
}

func (s stubRecordingShareService) AllowRead(context.Context, string, string) bool { return true }

func (s stubRecordingShareService) Touch(context.Context, string) {}

func (s stubRecordingShareService) RenderPage(*types.RecordingShare, string) ([]byte, error) {
	return []byte("<html>ok</html>"), nil
}

func newShareRouterForTest(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	return NewRouter(RouterParams{
		Config:                &config.Config{},
		SystemHandler:         &handler.SystemHandler{},
		RecordingShareHandler: handler.NewRecordingShareHandler(stubRecordingShareService{share: &types.RecordingShare{ID: "s1", Token: "tok"}}),
	})
}

// The whole point of a share link is that the reader — a person or an external
// agent — has no session. If the public route were registered after the auth
// middleware it would answer 401 and the feature would be silently dead.
func TestRecordingSharePublicRouteBypassesAuth(t *testing.T) {
	engine := newShareRouterForTest(t)

	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/share/tok.md", nil))

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Header().Get("Content-Type"), "text/markdown")
}

// ...while the management endpoints stay behind the session: minting a public
// capability is a signed-in action.
func TestRecordingShareManagementRouteRequiresAuth(t *testing.T) {
	engine := newShareRouterForTest(t)

	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/recording-shares", nil))

	assert.Equal(t, http.StatusUnauthorized, recorder.Code)
}
