// Package dashscopeasr implements Alibaba DashScope's recorded-audio
// transcription protocol. Unlike the OpenAI-shaped endpoint, this protocol is
// asynchronous and only accepts a publicly resolvable URL. Alibaba's own
// temporary-file endpoint turns a local byte slice into an oss:// URL, so the
// caller does not need an object store of its own.
//
// https://help.aliyun.com/zh/model-studio/paraformer-recorded-speech-recognition-restful-api
// https://help.aliyun.com/zh/model-studio/get-temporary-file-url
package dashscopeasr

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/Tencent/WeKnora/internal/models/api"
	secutils "github.com/Tencent/WeKnora/internal/utils"
)

// Config is everything the client needs, already resolved by the API layer.
type Config struct {
	Endpoint api.Endpoint
	Settings api.TranscriptionsSettings
	Retry    api.RetryPolicy
}

// Client talks DashScope's asynchronous recorded-audio protocol.
type Client struct {
	cfg Config
}

func New(cfg Config) *Client { return &Client{cfg: cfg} }

const (
	defaultPollInterval = 2 * time.Second
	// Long recordings (up to the product's 12 h ceiling) take well over the old
	// 30 minutes to transcribe; keep the poll bounded but leave real headroom.
	maxTaskWait = 2 * time.Hour
)

// nativeBase removes the OpenAI-compatible suffix, then appends the native
// API prefix. The model row normally stores the compatible-mode URL because
// that is what the chat/embedding models use.
func (c *Client) nativeBase() (string, error) {
	raw := strings.TrimRight(strings.TrimSpace(c.cfg.Endpoint.BaseURL), "/")
	if raw == "" {
		return "", fmt.Errorf("dashscope ASR: base URL is empty")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", fmt.Errorf("dashscope ASR: invalid base URL %q", raw)
	}
	path := strings.TrimRight(u.Path, "/")
	for _, marker := range []string{"/compatible-mode/v1", "/compatible-mode", "/api/v1"} {
		if i := strings.Index(path, marker); i >= 0 {
			path = path[:i]
			break
		}
	}
	path = strings.TrimRight(path, "/") + "/api/v1"
	u.Path = path
	u.RawQuery = ""
	return strings.TrimRight(u.String(), "/"), nil
}

func (c *Client) httpClient() *http.Client {
	if c.cfg.Endpoint.Client != nil {
		return c.cfg.Endpoint.Client
	}
	timeout := 60
	if c.cfg.Settings.RequestTimeout > 0 {
		timeout = c.cfg.Settings.RequestTimeout
	}
	return &http.Client{Timeout: time.Duration(timeout) * time.Second}
}

// checkRequest validates the file before any bytes leave the process. The
// vendor would reject an unsupported extension or oversized upload anyway,
// but that costs an upload first.
func (c *Client) checkRequest(req api.TranscriptionRequest) error {
	return c.checkFile(req.FileName, int64(len(req.Audio)))
}

type uploadPolicy struct {
	Policy             string `json:"policy"`
	Signature          string `json:"signature"`
	UploadDir          string `json:"upload_dir"`
	UploadHost         string `json:"upload_host"`
	ExpireInSeconds    int    `json:"expire_in_seconds"`
	OSSAccessKeyID     string `json:"oss_access_key_id"`
	XOSSObjectACL      string `json:"x_oss_object_acl"`
	XOSForbidOverwrite string `json:"x_oss_forbid_overwrite"`
}

type policyResponse struct {
	Data uploadPolicy `json:"data"`
}

func (c *Client) getPolicy(ctx context.Context) (*uploadPolicy, error) {
	base, err := c.nativeBase()
	if err != nil {
		return nil, err
	}
	target := base + "/uploads?action=getPolicy&model=" + url.QueryEscape(c.cfg.Endpoint.Model)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, fmt.Errorf("create upload policy request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if c.cfg.Endpoint.Auth != nil {
		c.cfg.Endpoint.Auth(req, nil)
	}
	secutils.ApplyCustomHeaders(req, c.cfg.Endpoint.Headers)
	if err := secutils.ValidateURLForSSRF(target); err != nil {
		return nil, fmt.Errorf("upload policy SSRF check failed: %w", err)
	}
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("get upload policy: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := api.ReadResponseCapped(resp.Body, 0)
	if err != nil {
		return nil, fmt.Errorf("read upload policy: %w", err)
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("get upload policy: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var decoded policyResponse
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("decode upload policy: %w", err)
	}
	if decoded.Data.UploadHost == "" || decoded.Data.UploadDir == "" {
		return nil, fmt.Errorf("upload policy reply is incomplete")
	}
	return &decoded.Data, nil
}

func (c *Client) checkFile(fileName string, size int64) error {
	if size <= 0 {
		return fmt.Errorf("audio file is empty")
	}
	if limit := c.cfg.Settings.MaxFileBytes; limit > 0 && size > int64(limit) {
		return fmt.Errorf(
			"%s transcription: the audio is %.1f MB; this model accepts at most %d MB per file",
			c.cfg.Endpoint.Model, float64(size)/(1<<20), limit>>20,
		)
	}
	if len(c.cfg.Settings.Formats) > 0 {
		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(fileName)), ".")
		if !slices.Contains(c.cfg.Settings.Formats, ext) {
			return fmt.Errorf("%s transcription: accepts %s audio, not %q",
				c.cfg.Endpoint.Model, strings.Join(c.cfg.Settings.Formats, "/"), fileName)
		}
	}
	return nil
}

func (c *Client) checkReader(fileName string, size int64) error {
	return c.checkFile(fileName, size)
}

// uploadAudioReader streams the file part with a known Content-Length. The
// multipart field order stays identical to uploadAudio; OSS rejects a file
// part that is not last.
func (c *Client) uploadAudioReader(
	ctx context.Context, policy *uploadPolicy, fileName string, data io.Reader, size int64,
) (string, error) {
	if err := secutils.ValidateURLForSSRF(policy.UploadHost); err != nil {
		return "", fmt.Errorf("upload host SSRF check failed: %w", err)
	}
	name := filepath.Base(fileName)
	if name == "." || name == "" {
		name = "audio.m4a"
	}
	objectKey := strings.TrimRight(policy.UploadDir, "/") + "/" + name

	var head bytes.Buffer
	writer := multipart.NewWriter(&head)
	for _, field := range []struct{ name, value string }{
		{"OSSAccessKeyId", policy.OSSAccessKeyID},
		{"Signature", policy.Signature},
		{"policy", policy.Policy},
		{"x-oss-object-acl", policy.XOSSObjectACL},
		{"x-oss-forbid-overwrite", policy.XOSForbidOverwrite},
		{"key", objectKey},
		{"success_action_status", "200"},
	} {
		if err := writer.WriteField(field.name, field.value); err != nil {
			return "", fmt.Errorf("encode upload form: %w", err)
		}
	}
	if _, err := writer.CreateFormFile("file", name); err != nil {
		return "", fmt.Errorf("encode upload file: %w", err)
	}
	header := append([]byte(nil), head.Bytes()...)
	if err := writer.Close(); err != nil {
		return "", fmt.Errorf("close upload form: %w", err)
	}
	footer := append([]byte(nil), head.Bytes()[len(header):]...)
	contentLength := int64(len(header)) + size + int64(len(footer))

	body := io.MultiReader(bytes.NewReader(header), data, bytes.NewReader(footer))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, policy.UploadHost, body)
	if err != nil {
		return "", fmt.Errorf("create upload request: %w", err)
	}
	req.ContentLength = contentLength
	req.Header.Set("Content-Type", writer.FormDataContentType())
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return "", fmt.Errorf("upload audio: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	responseBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", fmt.Errorf("upload audio: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(responseBody)))
	}
	return "oss://" + objectKey, nil
}

// uploadAudio posts the local bytes to DashScope's temporary OSS space. The
// file part must be last: OSS's post-policy upload rejects it otherwise.
func (c *Client) uploadAudio(ctx context.Context, policy *uploadPolicy, fileName string, data []byte) (string, error) {
	if err := secutils.ValidateURLForSSRF(policy.UploadHost); err != nil {
		return "", fmt.Errorf("upload host SSRF check failed: %w", err)
	}
	name := filepath.Base(fileName)
	if name == "." || name == "" {
		name = "audio.m4a"
	}
	objectKey := strings.TrimRight(policy.UploadDir, "/") + "/" + name

	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	for _, field := range []struct{ name, value string }{
		{"OSSAccessKeyId", policy.OSSAccessKeyID},
		{"Signature", policy.Signature},
		{"policy", policy.Policy},
		{"x-oss-object-acl", policy.XOSSObjectACL},
		{"x-oss-forbid-overwrite", policy.XOSForbidOverwrite},
		{"key", objectKey},
		{"success_action_status", "200"},
	} {
		if err := writer.WriteField(field.name, field.value); err != nil {
			return "", fmt.Errorf("encode upload form: %w", err)
		}
	}
	part, err := writer.CreateFormFile("file", name)
	if err != nil {
		return "", fmt.Errorf("encode upload file: %w", err)
	}
	if _, err := part.Write(data); err != nil {
		return "", fmt.Errorf("write upload file: %w", err)
	}
	if err := writer.Close(); err != nil {
		return "", fmt.Errorf("close upload form: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, policy.UploadHost, &buf)
	if err != nil {
		return "", fmt.Errorf("create upload request: %w", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return "", fmt.Errorf("upload audio: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", fmt.Errorf("upload audio: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return "oss://" + objectKey, nil
}

type submittedTask struct {
	Output struct {
		TaskID     string `json:"task_id"`
		TaskStatus string `json:"task_status"`
	} `json:"output"`
	Error *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type taskResult struct {
	SubtaskStatus    string `json:"subtask_status"`
	Code             string `json:"code"`
	Message          string `json:"message"`
	TranscriptionURL string `json:"transcription_url"`
	Output           struct {
		TranscriptionURL string `json:"transcription_url"`
	} `json:"output"`
}

type taskResponse struct {
	Output struct {
		TaskID     string       `json:"task_id"`
		TaskStatus string       `json:"task_status"`
		Code       string       `json:"code"`
		Message    string       `json:"message"`
		Results    []taskResult `json:"results"`
	} `json:"output"`
	Error *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func resultURL(result *taskResult) string {
	if result.Output.TranscriptionURL != "" {
		return result.Output.TranscriptionURL
	}
	return result.TranscriptionURL
}

func (c *Client) submit(ctx context.Context, ossURL, language string) (string, error) {
	base, err := c.nativeBase()
	if err != nil {
		return "", err
	}
	params := map[string]any{"channel_id": []int{0}}
	if language != "" {
		params["language_hints"] = []string{language}
	}
	body := map[string]any{
		"model":      c.cfg.Endpoint.Model,
		"input":      map[string]any{"file_urls": []string{ossURL}},
		"parameters": params,
	}
	endpoint := c.cfg.Endpoint
	endpoint.URL = ""
	headers := make(map[string]string, len(endpoint.Headers)+2)
	for k, v := range endpoint.Headers {
		headers[k] = v
	}
	headers["X-DashScope-Async"] = "enable"
	headers["X-DashScope-OssResourceResolve"] = "enable"
	endpoint.Headers = headers

	var decoded submittedTask
	if err := endpoint.PostJSONWithRetry(ctx, base+"/services/audio/asr/transcription", body, &decoded, c.cfg.Retry, "paraformer submit"); err != nil {
		return "", err
	}
	if decoded.Error != nil && decoded.Error.Message != "" {
		return "", fmt.Errorf("paraformer submit: %s", decoded.Error.Message)
	}
	if decoded.Output.TaskID == "" {
		return "", fmt.Errorf("paraformer submit reply carries no task_id")
	}
	return decoded.Output.TaskID, nil
}

func (c *Client) poll(ctx context.Context, taskID string) (*taskResponse, error) {
	base, err := c.nativeBase()
	if err != nil {
		return nil, err
	}
	target := base + "/tasks/" + url.PathEscape(taskID)
	endpoint := c.cfg.Endpoint
	endpoint.URL = ""
	deadline := time.Now().Add(maxTaskWait)
	for {
		var decoded taskResponse
		if err := endpoint.PostJSONWithRetry(ctx, target, map[string]any{}, &decoded, c.cfg.Retry, "paraformer poll"); err != nil {
			return nil, err
		}
		if decoded.Error != nil && decoded.Error.Message != "" {
			return nil, fmt.Errorf("paraformer poll: %s", decoded.Error.Message)
		}
		switch strings.ToUpper(decoded.Output.TaskStatus) {
		case "SUCCEEDED":
			return &decoded, nil
		case "FAILED":
			if decoded.Output.Code == "SUCCESS_WITH_NO_VALID_FRAGMENT" {
				// The task completed but found no speech. This is an empty
				// transcript, not a transport/provider failure.
				return &decoded, nil
			}
			return nil, fmt.Errorf("paraformer task %s ended with status %s: %s %s",
				taskID, decoded.Output.TaskStatus, decoded.Output.Code, decoded.Output.Message)
		case "CANCELED", "CANCELLED", "UNKNOWN":
			return nil, fmt.Errorf("paraformer task %s ended with status %s", taskID, decoded.Output.TaskStatus)
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("paraformer task %s did not finish within %v", taskID, maxTaskWait)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(defaultPollInterval):
		}
	}
}

type transcriptDocument struct {
	Properties struct {
		OriginalDurationInMilliseconds int `json:"original_duration_in_milliseconds"`
	} `json:"properties"`
	Transcripts []struct {
		Text      string `json:"text"`
		Sentences []struct {
			BeginTime int    `json:"begin_time"`
			EndTime   int    `json:"end_time"`
			Text      string `json:"text"`
		} `json:"sentences"`
	} `json:"transcripts"`
}

func (c *Client) downloadTranscript(ctx context.Context, target string) (*api.Transcription, error) {
	if err := secutils.ValidateURLForSSRF(target); err != nil {
		return nil, fmt.Errorf("transcript URL SSRF check failed: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, fmt.Errorf("create transcript request: %w", err)
	}
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("download transcript: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := api.ReadResponseCapped(resp.Body, 0)
	if err != nil {
		return nil, fmt.Errorf("read transcript: %w", err)
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("download transcript: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var decoded transcriptDocument
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("decode transcript: %w", err)
	}
	texts := make([]string, 0, len(decoded.Transcripts))
	var segments []api.TranscriptionSegment
	for _, transcript := range decoded.Transcripts {
		if strings.TrimSpace(transcript.Text) != "" {
			texts = append(texts, strings.TrimSpace(transcript.Text))
		}
		for _, sentence := range transcript.Sentences {
			segments = append(segments, api.TranscriptionSegment{
				Start: float64(sentence.BeginTime) / 1000,
				End:   float64(sentence.EndTime) / 1000,
				Text:  strings.TrimSpace(sentence.Text),
			})
		}
	}
	out := &api.Transcription{
		Text:     strings.TrimSpace(strings.Join(texts, "\n")),
		Segments: segments,
		Duration: float64(decoded.Properties.OriginalDurationInMilliseconds) / 1000,
	}
	if out.Text == "" && len(segments) > 0 {
		parts := make([]string, 0, len(segments))
		for _, segment := range segments {
			if segment.Text != "" {
				parts = append(parts, segment.Text)
			}
		}
		out.Text = strings.TrimSpace(strings.Join(parts, " "))
	}
	return out, nil
}

func (c *Client) Transcribe(ctx context.Context, req api.TranscriptionRequest) (*api.Transcription, error) {
	if err := c.checkRequest(req); err != nil {
		return nil, err
	}
	policy, err := c.getPolicy(ctx)
	if err != nil {
		return nil, err
	}
	ossURL, err := c.uploadAudio(ctx, policy, req.FileName, req.Audio)
	if err != nil {
		return nil, err
	}
	return c.finish(ctx, ossURL, req.Language)
}

// TranscribeReader is the long-recording path: it streams the file into the
// DashScope temporary upload instead of buffering the whole audio and the
// multipart body in memory. The optional interface is asserted by the
// recording worker; older callers keep using Transcribe([]byte).
func (c *Client) TranscribeReader(
	ctx context.Context, r io.Reader, size int64, fileName string,
) (*api.Transcription, error) {
	if err := c.checkReader(fileName, size); err != nil {
		return nil, err
	}
	policy, err := c.getPolicy(ctx)
	if err != nil {
		return nil, err
	}
	ossURL, err := c.uploadAudioReader(ctx, policy, fileName, r, size)
	if err != nil {
		return nil, err
	}
	return c.finish(ctx, ossURL, "")
}

func (c *Client) finish(ctx context.Context, ossURL, language string) (*api.Transcription, error) {
	taskID, err := c.submit(ctx, ossURL, language)
	if err != nil {
		return nil, err
	}
	task, err := c.poll(ctx, taskID)
	if err != nil {
		return nil, err
	}
	if task.Output.Code == "SUCCESS_WITH_NO_VALID_FRAGMENT" {
		return &api.Transcription{Text: ""}, nil
	}
	if len(task.Output.Results) == 0 {
		return nil, fmt.Errorf("paraformer task %s returned no results", taskID)
	}
	for i := range task.Output.Results {
		result := &task.Output.Results[i]
		if result.SubtaskStatus != "" && !strings.EqualFold(result.SubtaskStatus, "SUCCEEDED") {
			return nil, fmt.Errorf("paraformer task %s subtask ended with status %s: %s %s",
				taskID, result.SubtaskStatus, result.Code, result.Message)
		}
		if result.Code != "" || result.Message != "" {
			return nil, fmt.Errorf("paraformer task %s failed: %s %s", taskID, result.Code, result.Message)
		}
		target := resultURL(result)
		if target == "" {
			continue
		}
		return c.downloadTranscript(ctx, target)
	}
	return nil, fmt.Errorf("paraformer task %s returned no transcription URL", taskID)
}
