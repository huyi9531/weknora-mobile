package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/hibiken/asynq"
	"github.com/stretchr/testify/require"
)

type fakeRecordingService struct {
	created     *types.Recording
	createMeta  types.RecordingCreateMeta
	createCalls int
}

func (f *fakeRecordingService) Create(
	_ context.Context, tenantID uint64, creatorID string, _ *multipart.FileHeader, meta types.RecordingCreateMeta,
) (*types.Recording, error) {
	f.createCalls++
	f.createMeta = meta
	return f.created, nil
}
func (f *fakeRecordingService) Get(context.Context, uint64, string, string) (*types.Recording, error) {
	return f.created, nil
}
func (f *fakeRecordingService) List(context.Context, uint64, string, string, int) ([]*types.Recording, string, error) {
	return []*types.Recording{f.created}, "", nil
}
func (f *fakeRecordingService) Patch(context.Context, uint64, string, string, string, *types.RecordingSummary) (*types.Recording, error) {
	return f.created, nil
}
func (f *fakeRecordingService) Retry(context.Context, uint64, string, string, string) error {
	return nil
}
func (f *fakeRecordingService) SaveToKB(context.Context, uint64, string, string, string, types.RecordingSaveOptions) (*types.RecordingExport, error) {
	return nil, nil
}
func (f *fakeRecordingService) Delete(context.Context, uint64, string, string) error { return nil }
func (f *fakeRecordingService) ProcessTranscribe(context.Context, *asynq.Task) error { return nil }
func (f *fakeRecordingService) ProcessSummarize(context.Context, *asynq.Task) error  { return nil }
func (f *fakeRecordingService) CleanupExpired(context.Context) error                 { return nil }

func TestRecordingHandlerRejectsCardAudioNotOwned(t *testing.T) {
	gin.SetMode(gin.TestMode)
	service := &fakeRecordingService{}
	cards := &fakeCardService{verifyErr: werrors.NewConflictError(types.CardErrBoundToOther)}
	var captured error
	router := gin.New()
	router.POST("/recordings", func(c *gin.Context) {
		ctx := context.WithValue(c.Request.Context(), types.TenantIDContextKey, uint64(7))
		ctx = context.WithValue(ctx, types.UserIDContextKey, "user-1")
		c.Request = c.Request.WithContext(ctx)
		NewRecordingHandler(service, nil, nil, nil, cards).Create(c)
		if len(c.Errors) > 0 {
			captured = c.Errors.Last().Err
		}
	})

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	require.NoError(t, writer.WriteField("id", "5f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d"))
	require.NoError(t, writer.WriteField("title", "别人的录音"))
	require.NoError(t, writer.WriteField("duration_seconds", "60"))
	require.NoError(t, writer.WriteField("source", "card"))
	require.NoError(t, writer.WriteField("device_id", "D1:A1:D6:00:00:09"))
	require.NoError(t, writer.WriteField("card_sn", "SN-OTHER"))
	part, err := writer.CreateFormFile("audio", "note.ogg")
	require.NoError(t, err)
	_, err = part.Write([]byte("OggS"))
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/recordings", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	router.ServeHTTP(recorder, req)

	// The handler records the ownership error; what matters is that no recording
	// row is created for a card the caller does not own.
	require.Error(t, captured)
	require.Zero(t, service.createCalls)
}

func TestRecordingHandlerCreateReadsMultipartMetadata(t *testing.T) {
	gin.SetMode(gin.TestMode)
	service := &fakeRecordingService{created: &types.Recording{
		ID: "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d", Title: "客户拜访",
		Status: types.RecordingStatusTranscribing, CreatedAt: time.Now(), UpdatedAt: time.Now(),
	}}
	router := gin.New()
	router.POST("/recordings", func(c *gin.Context) {
		ctx := context.WithValue(c.Request.Context(), types.TenantIDContextKey, uint64(7))
		ctx = context.WithValue(ctx, types.UserIDContextKey, "user-1")
		c.Request = c.Request.WithContext(ctx)
		NewRecordingHandler(service, nil, nil, nil, nil).Create(c)
	})

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	require.NoError(t, writer.WriteField("id", "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d"))
	require.NoError(t, writer.WriteField("title", "客户拜访"))
	require.NoError(t, writer.WriteField("duration_seconds", "90"))
	// Manual upload: no card serial to verify, so the ownership check is skipped.
	require.NoError(t, writer.WriteField("source", "upload"))
	part, err := writer.CreateFormFile("audio", "note.ogg")
	require.NoError(t, err)
	_, err = part.Write([]byte("ogg"))
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	req := httptest.NewRequest(http.MethodPost, "/recordings", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, req)

	require.Equal(t, http.StatusCreated, recorder.Code)
	require.Equal(t, 1, service.createCalls)
	require.Equal(t, 90, service.createMeta.DurationSeconds)
	require.Equal(t, "客户拜访", service.createMeta.Title)
	var response struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &response))
	require.Equal(t, "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d", response.Data.ID)
}
