package asr

import (
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParaformerUsesTemporaryUploadAndAsyncTask(t *testing.T) {
	allowLoopback(t)
	var calls atomic.Int32
	var uploadOrder []string
	var submitBody map[string]any
	var submitHeaders http.Header
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/uploads":
			assert.Equal(t, "getPolicy", r.URL.Query().Get("action"))
			assert.Equal(t, "paraformer-v2", r.URL.Query().Get("model"))
			_, _ = w.Write([]byte(`{"data":{"policy":"p","signature":"s","upload_dir":"dashscope-instant/test","upload_host":"` + "http://" + r.Host + `/upload","expire_in_seconds":300,"oss_access_key_id":"ak","x_oss_object_acl":"private","x_oss_forbid_overwrite":"true"}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/upload":
			mediaType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
			require.NoError(t, err)
			require.Equal(t, "multipart/form-data", mediaType)
			reader := multipart.NewReader(r.Body, params["boundary"])
			for {
				part, err := reader.NextPart()
				if err == io.EOF {
					break
				}
				require.NoError(t, err)
				uploadOrder = append(uploadOrder, part.FormName())
				if part.FormName() == "file" {
					assert.Equal(t, "meeting.m4a", part.FileName())
					data, _ := io.ReadAll(part)
					assert.Equal(t, "audio-bytes", string(data))
				}
			}
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/services/audio/asr/transcription":
			require.NoError(t, json.NewDecoder(r.Body).Decode(&submitBody))
			submitHeaders = r.Header.Clone()
			_, _ = w.Write([]byte(`{"output":{"task_id":"task-1","task_status":"PENDING"}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/tasks/task-1":
			_, _ = w.Write([]byte(`{"output":{"task_id":"task-1","task_status":"SUCCEEDED","results":[{"output":{"transcription_url":"http://` + r.Host + `/result.json"}}]}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/result.json":
			_, _ = w.Write([]byte(`{"properties":{"original_duration_in_milliseconds":3834},"transcripts":[{"text":"hello world","sentences":[{"begin_time":100,"end_time":3820,"text":"hello world"}]}]}`))
		default:
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.String())
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)

	a, err := NewASR(&Config{
		Source: types.ModelSourceRemote, Provider: "aliyun", BaseURL: server.URL,
		ModelName: "paraformer-v2", APIKey: "k",
	})
	require.NoError(t, err)
	out, err := a.Transcribe(WithLanguage(t.Context(), "zh"), []byte("audio-bytes"), "meeting.m4a")
	require.NoError(t, err)

	assert.Equal(t, "hello world", out.Text)
	assert.InDelta(t, 3.834, out.Duration, 0.0001)
	require.Len(t, out.Segments, 1)
	assert.Equal(t, "hello world", out.Segments[0].Text)
	assert.Equal(t, []string{"OSSAccessKeyId", "Signature", "policy", "x-oss-object-acl", "x-oss-forbid-overwrite", "key", "success_action_status", "file"}, uploadOrder)
	assert.Equal(t, "enable", submitHeaders.Get("X-DashScope-Async"))
	assert.Equal(t, "enable", submitHeaders.Get("X-DashScope-OssResourceResolve"))
	assert.Equal(t, []any{"oss://dashscope-instant/test/meeting.m4a"}, submitBody["input"].(map[string]any)["file_urls"])
	assert.Equal(t, []any{"zh"}, submitBody["parameters"].(map[string]any)["language_hints"])
	assert.Equal(t, int32(5), calls.Load())
}

func TestParaformerRejectsUnsupportedFormatBeforeUpload(t *testing.T) {
	allowLoopback(t)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		t.Errorf("unexpected request: %s %s", r.Method, r.URL.String())
	}))
	t.Cleanup(server.Close)

	a, err := NewASR(&Config{
		Source: types.ModelSourceRemote, Provider: "aliyun", BaseURL: server.URL,
		ModelName: "paraformer-v2", APIKey: "k",
	})
	require.NoError(t, err)
	_, err = a.Transcribe(t.Context(), []byte("not audio"), "notes.txt")
	require.Error(t, err)
	assert.True(t, strings.Contains(err.Error(), "accepts"))
	assert.Zero(t, calls.Load())
}
