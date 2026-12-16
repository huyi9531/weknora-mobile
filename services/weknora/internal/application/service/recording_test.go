package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Tencent/WeKnora/internal/application/repository"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/hibiken/asynq"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type recordingTestFileService struct {
	saved   int
	deleted int
	data    []byte
}

func (f *recordingTestFileService) CheckConnectivity(context.Context) error { return nil }
func (f *recordingTestFileService) SaveFile(
	_ context.Context, file *multipart.FileHeader, _ uint64, _ string,
) (string, error) {
	src, err := file.Open()
	if err != nil {
		return "", err
	}
	defer src.Close()
	data, err := io.ReadAll(src)
	if err != nil {
		return "", err
	}
	f.data = data
	f.saved++
	return "local://recording/" + file.Filename, nil
}
func (f *recordingTestFileService) SaveBytes(context.Context, []byte, uint64, string, bool) (string, error) {
	return "", nil
}
func (f *recordingTestFileService) GetFile(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(f.data)), nil
}
func (f *recordingTestFileService) GetFileURL(context.Context, string) (string, error) {
	return "", nil
}
func (f *recordingTestFileService) DeleteFile(context.Context, string) error {
	f.deleted++
	return nil
}
func (f *recordingTestFileService) CopyFile(context.Context, string, uint64, string) (string, error) {
	return "", nil
}

type recordingTestEnqueuer struct {
	taskTypes []string
}

func (e *recordingTestEnqueuer) Enqueue(task *asynq.Task, _ ...asynq.Option) (*asynq.TaskInfo, error) {
	e.taskTypes = append(e.taskTypes, task.Type())
	return &asynq.TaskInfo{}, nil
}

func recordingTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&types.Recording{}, &types.RecordingExport{}))
	return db
}

func recordingTestUpload(t *testing.T, name string, data []byte) *multipart.FileHeader {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("audio", name)
	require.NoError(t, err)
	_, err = part.Write(data)
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	req := httptest.NewRequest(http.MethodPost, "/", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	require.NoError(t, req.ParseMultipartForm(1<<20))
	return req.MultipartForm.File["audio"][0]
}

func TestRecordingServiceCreateIsIdempotentAndEnqueuesOnce(t *testing.T) {
	files := &recordingTestFileService{}
	enqueuer := &recordingTestEnqueuer{}
	svc := NewRecordingService(repository.NewRecordingRepository(recordingTestDB(t)), files, nil, nil, nil, nil, enqueuer)
	ctx := context.Background()
	meta := types.RecordingCreateMeta{
		ID: "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d", Title: "客户拜访",
		DurationSeconds: 90, Source: "card", DeviceID: "CB08",
	}

	first, err := svc.Create(ctx, 7, "user-1", recordingTestUpload(t, "note.ogg", []byte("ogg")), meta)
	require.NoError(t, err)
	require.Equal(t, "客户拜访", first.Title)
	require.Equal(t, types.RecordingStatusTranscribing, first.Status)
	require.Equal(t, 1, files.saved)
	require.Equal(t, []string{types.TypeRecordingTranscribe}, enqueuer.taskTypes)

	second, err := svc.Create(ctx, 7, "user-1", recordingTestUpload(t, "note.ogg", []byte("ogg")), meta)
	require.NoError(t, err)
	require.Equal(t, first.ID, second.ID)
	require.Equal(t, 1, files.saved, "a retry must not save the same recording twice")
	require.Len(t, enqueuer.taskTypes, 1, "a retry must not enqueue a duplicate task")
}

func TestRecordingServiceAcceptsMultiHourRecordings(t *testing.T) {
	files := &recordingTestFileService{}
	enqueuer := &recordingTestEnqueuer{}
	svc := NewRecordingService(repository.NewRecordingRepository(recordingTestDB(t)), files, nil, nil, nil, nil, enqueuer)

	// A two-and-a-half-hour meeting must sync; the old 2 h ceiling rejected it
	// before saving the audio at all.
	created, err := svc.Create(context.Background(), 7, "user-1", recordingTestUpload(t, "note.ogg", []byte("ogg")), types.RecordingCreateMeta{
		ID: "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d", DurationSeconds: 9000,
	})
	require.NoError(t, err)
	require.Equal(t, 9000, created.DurationSeconds)
	require.Equal(t, 1, files.saved)
	require.Equal(t, []string{types.TypeRecordingTranscribe}, enqueuer.taskTypes)
}

func TestRecordingServiceRejectsProductLimits(t *testing.T) {
	files := &recordingTestFileService{}
	svc := NewRecordingService(repository.NewRecordingRepository(recordingTestDB(t)), files, nil, nil, nil, nil, &recordingTestEnqueuer{})
	upload := recordingTestUpload(t, "note.ogg", []byte("ogg"))

	_, err := svc.Create(context.Background(), 7, "user-1", upload, types.RecordingCreateMeta{
		ID: "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d", DurationSeconds: types.RecordingMaxDurationSeconds + 1,
	})
	require.ErrorContains(t, err, "12 小时")
	require.Equal(t, 0, files.saved)
}

func TestParseRecordingSummaryKeepsOnlyUsableSections(t *testing.T) {
	raw := `{
		"title": "客户拜访：预算与下一步",
		"tldr": "客户预算 80 万，先做试点。",
		"key_points": [{"text": "客户最在意实施周期", "start_ms": 760000}],
		"decisions": [],
		"todos": [{"task": "下周五前发试点方案", "owner": "", "due": "下周五", "start_ms": 1690000}],
		"risks": [],
		"open_questions": []
	}`
	summary, err := parseRecordingSummary(raw, 1938)
	require.NoError(t, err)
	require.Equal(t, "客户拜访：预算与下一步", summary.Title)
	require.Len(t, summary.KeyPoints, 1)
	require.Nil(t, summary.Decisions)
	require.Len(t, summary.Todos, 1)
	require.Empty(t, summary.Todos[0].Owner)
	require.Equal(t, int64(1690000), summary.Todos[0].StartMs)
}

func TestGeneratedRecordingTitleDetection(t *testing.T) {
	require.True(t, isGeneratedRecordingTitle("录音 2026-11-20 21:55"))
	require.False(t, isGeneratedRecordingTitle("客户拜访"))
	require.False(t, isGeneratedRecordingTitle("录音"))
}

func TestParseRecordingSummaryAllowsEmptyKeyPoints(t *testing.T) {
	raw := `{
		"title": "数字测试",
		"tldr": "录音内容仅为数字计数，无实质会议信息。",
		"key_points": [],
		"decisions": [],
		"todos": [],
		"risks": [],
		"open_questions": []
	}`
	summary, err := parseRecordingSummary(raw, 61)
	require.NoError(t, err)
	require.Equal(t, "数字测试", summary.Title)
	require.NotNil(t, summary.KeyPoints)
	require.Empty(t, summary.KeyPoints)
}

func TestRenderRecordingMarkdownOmitsEmptySections(t *testing.T) {
	now := time.Date(2026, 11, 20, 2, 0, 0, 0, time.UTC)
	summary := types.RecordingSummary{
		Title: "客户拜访", TLDR: "先做试点。",
		KeyPoints: []types.RecordingSummaryPoint{{Text: "预算 80 万", StartMs: 12000}},
	}
	encoded, err := json.Marshal(summary)
	require.NoError(t, err)
	recording := &types.Recording{
		ID: "rec-1", Title: "客户拜访", CreatedAt: now, DurationSeconds: 90,
		SummaryJSON: encoded, TranscriptText: "你好", TranscriptSegments: types.JSON(`[{"start_ms":0,"end_ms":2000,"text":"你好"}]`),
	}
	content := renderRecordingMarkdown(recording, true)
	require.Contains(t, content, "## 要点")
	require.Contains(t, content, "预算 80 万（00:12）")
	require.NotContains(t, content, "## 决定")
	require.NotContains(t, content, "## 待办")
	require.Contains(t, content, "## 逐字稿")
	require.Contains(t, content, "[00:00] 你好")
}
