package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeCardService struct {
	state      types.CardBindingState
	binding    *types.CardBinding
	bindErr    error
	unbindErr  error
	listErr    error
	verifyErr  error
	lastUnbind struct{ user, sn, mac string }
}

func (f *fakeCardService) Lookup(context.Context, string, string) (types.CardBindingState, error) {
	return f.state, nil
}

func (f *fakeCardService) Bind(context.Context, string, uint64, string, string, string) (*types.CardBinding, error) {
	return f.binding, f.bindErr
}

func (f *fakeCardService) Unbind(_ context.Context, userID, sn, mac string) error {
	f.lastUnbind.user, f.lastUnbind.sn, f.lastUnbind.mac = userID, sn, mac

	return f.unbindErr
}

func (f *fakeCardService) List(context.Context, string) ([]*types.CardBinding, error) {
	if f.listErr != nil {
		return nil, f.listErr
	}

	return []*types.CardBinding{f.binding}, nil
}

func (f *fakeCardService) VerifyOwnership(context.Context, string, string, string) error {
	return f.verifyErr
}

// newCardTestRouter mounts the handler the same way the real router does: the
// caller's tenant and user are taken from the request context.
func newCardTestRouter(handler *CardHandler) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	withCaller := func(c *gin.Context) {
		ctx := context.WithValue(c.Request.Context(), types.TenantIDContextKey, uint64(7))
		ctx = context.WithValue(ctx, types.UserIDContextKey, "user-1")
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	}

	router.GET("/cards/lookup", withCaller, handler.Lookup)
	router.POST("/cards/bind", withCaller, handler.Bind)
	router.DELETE("/cards/bind", withCaller, handler.Unbind)
	router.GET("/cards", withCaller, handler.List)

	return router
}

func TestCardHandlerLookupReturnsStateOnly(t *testing.T) {
	svc := &fakeCardService{state: types.CardStateOther}
	router := newCardTestRouter(NewCardHandler(svc))

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/cards/lookup?mac=D1:A1:D6:00:00:01", nil)
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusOK, recorder.Code)

	var body struct {
		Data map[string]string `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	assert.Equal(t, "other", body.Data["state"])
	assert.Len(t, body.Data, 1, "lookup must not leak owner details")
}

func TestCardHandlerBindReturnsPayload(t *testing.T) {
	sn := "SN-0001"
	svc := &fakeCardService{binding: &types.CardBinding{
		ID: "b1", SN: &sn, MAC: "D1:A1:D6:00:00:01", DeviceName: "CB08",
	}}
	router := newCardTestRouter(NewCardHandler(svc))

	recorder := httptest.NewRecorder()
	body := strings.NewReader(`{"sn":"SN-0001","mac":"D1:A1:D6:00:00:01","name":"CB08"}`)
	req := httptest.NewRequest(http.MethodPost, "/cards/bind", body)
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusOK, recorder.Code)

	var payload struct {
		Data map[string]string `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
	assert.Equal(t, "SN-0001", payload.Data["sn"])
	assert.Equal(t, "D1:A1:D6:00:00:01", payload.Data["mac"])
}

func TestCardHandlerUnbindPassesIdentifiers(t *testing.T) {
	svc := &fakeCardService{}
	router := newCardTestRouter(NewCardHandler(svc))

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodDelete, "/cards/bind?sn=SN-0001", nil)
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, "user-1", svc.lastUnbind.user)
	assert.Equal(t, "SN-0001", svc.lastUnbind.sn)
}

func TestCardHandlerListReturnsOwnedCards(t *testing.T) {
	svc := &fakeCardService{binding: &types.CardBinding{ID: "b1", MAC: "D1:A1:D6:00:00:01"}}
	router := newCardTestRouter(NewCardHandler(svc))

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/cards", nil)
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "D1:A1:D6:00:00:01")
}
