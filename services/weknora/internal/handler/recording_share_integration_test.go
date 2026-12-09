package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Tencent/WeKnora/internal/application/repository"
	"github.com/Tencent/WeKnora/internal/application/service"
	"github.com/Tencent/WeKnora/internal/middleware"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// newRecordingShareIntegrationRouter wires the real handler, service and
// repository over the real SQLite schema. The handler unit tests prove the HTTP
// contract; this one proves the pieces agree — the migration, the GORM queries,
// expiry, revocation and the "snapshot survives the recording" promise.
func newRecordingShareIntegrationRouter(t *testing.T) (*gin.Engine, *gorm.DB) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	db, err := gorm.Open(
		sqlite.Open("file:recording-share-integration-"+t.Name()+"?mode=memory&cache=shared"),
		&gorm.Config{},
	)
	require.NoError(t, err)

	sql, err := os.ReadFile("../../migrations/sqlite/000057_recording_shares.up.sql")
	require.NoError(t, err)
	require.NoError(t, db.Exec(string(sql)).Error)

	svc := service.NewRecordingShareService(repository.NewRecordingShareRepository(db))
	h := NewRecordingShareHandler(svc)

	router := gin.New()
	router.Use(middleware.ErrorHandler())
	withCaller := func(c *gin.Context) {
		ctx := context.WithValue(c.Request.Context(), types.TenantIDContextKey, uint64(5))
		ctx = context.WithValue(ctx, types.UserIDContextKey, "user-1")
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	}

	router.POST("/api/v1/recording-shares", withCaller, h.Create)
	router.GET("/api/v1/recording-shares", withCaller, h.List)
	router.DELETE("/api/v1/recording-shares/:id", withCaller, h.Revoke)
	router.GET("/share/:token", h.ServePublic)

	return router, db
}

func createShareViaAPI(t *testing.T, router *gin.Engine) types.RecordingShareClient {
	t.Helper()

	body := `{"recording_id":"rec-1","title":"周会","markdown":"# 周会\n\n## 待办\n\n- 交付合同草稿\n"}`
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/recording-shares", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusCreated, recorder.Code, recorder.Body.String())

	var resp struct {
		Data types.RecordingShareClient `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &resp))

	return resp.Data
}

func TestRecordingShareIntegrationSnapshotOutlivesTheRecording(t *testing.T) {
	router, db := newRecordingShareIntegrationRouter(t)
	share := createShareViaAPI(t, router)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, share.MarkdownPath, nil))
	require.Equal(t, http.StatusOK, recorder.Code)
	require.Contains(t, recorder.Body.String(), "## 待办")

	// The recording itself is a 24-hour draft: CleanupExpired deletes the row and
	// the audio. The link must not care.
	require.NoError(t, db.Exec(`CREATE TABLE recordings (id VARCHAR(36) PRIMARY KEY)`).Error)
	require.NoError(t, db.Exec(`INSERT INTO recordings (id) VALUES ('rec-1')`).Error)
	require.NoError(t, db.Exec(`DELETE FROM recordings WHERE id = 'rec-1'`).Error)

	recorder = httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, share.MarkdownPath, nil))
	assert.Equal(t, http.StatusOK, recorder.Code, "the snapshot must survive the recording's own TTL")
}

func TestRecordingShareIntegrationIsIdempotentAndRevocable(t *testing.T) {
	router, _ := newRecordingShareIntegrationRouter(t)

	first := createShareViaAPI(t, router)
	second := createShareViaAPI(t, router)
	require.Equal(t, first.ID, second.ID, "a second tap must reuse the live link")

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodDelete, "/api/v1/recording-shares/"+first.ID, nil))
	require.Equal(t, http.StatusOK, recorder.Code)

	recorder = httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, first.MarkdownPath, nil))
	require.Equal(t, http.StatusNotFound, recorder.Code)

	// A revoked link and an unknown token are indistinguishable from outside.
	revokedBody := recorder.Body.String()

	recorder = httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/share/nosuchtoken.md", nil))
	require.Equal(t, http.StatusNotFound, recorder.Code)
	assert.Equal(t, revokedBody, recorder.Body.String())

	// After revoking, sharing again mints a new capability rather than reviving
	// the dead one.
	third := createShareViaAPI(t, router)
	assert.NotEqual(t, first.ID, third.ID)
	assert.NotEqual(t, first.Path, third.Path)
}

func TestRecordingShareIntegrationExpiredLinkIsGone(t *testing.T) {
	router, db := newRecordingShareIntegrationRouter(t)
	share := createShareViaAPI(t, router)

	require.NoError(t, db.Exec(
		`UPDATE recording_shares SET expires_at = ?`,
		time.Now().UTC().Add(-time.Minute),
	).Error)

	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, share.MarkdownPath, nil))
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

func TestRecordingShareIntegrationCountsReadsOncePerMinute(t *testing.T) {
	router, db := newRecordingShareIntegrationRouter(t)
	share := createShareViaAPI(t, router)

	for range 5 {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, share.MarkdownPath, nil))
		require.Equal(t, http.StatusOK, recorder.Code)
	}

	var row struct {
		AccessCount int
		LastAccess  *time.Time
	}
	require.NoError(t, db.Raw(
		`SELECT access_count, last_accessed_at AS last_access FROM recording_shares WHERE id = ?`, share.ID,
	).Scan(&row).Error)
	assert.Equal(t, 1, row.AccessCount, "five reads within a minute are one counter write")
	assert.NotNil(t, row.LastAccess)
}
