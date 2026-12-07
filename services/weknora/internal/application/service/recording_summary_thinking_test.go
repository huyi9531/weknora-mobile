package service

import (
	"context"
	"testing"

	"github.com/Tencent/WeKnora/internal/models/api"
	"github.com/Tencent/WeKnora/internal/models/chat"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/stretchr/testify/require"
)

// recordingSummaryChat scripts the summary model: every ChatStream call pops
// the next reply, so the normal call and the repair call can be inspected
// separately.
type recordingSummaryChat struct {
	script        []string
	thinking      string
	chatCalls     []*chat.ChatOptions
	streamCalls   []*chat.ChatOptions
	streamCallIdx int
}

func (*recordingSummaryChat) GetModelName() string { return "qwen3.8-flash" }

func (*recordingSummaryChat) GetModelID() string { return "model-qwen" }

func (m *recordingSummaryChat) Chat(
	_ context.Context, _ []chat.Message, opts *chat.ChatOptions,
) (*types.ChatResponse, error) {
	m.chatCalls = append(m.chatCalls, opts)

	return &types.ChatResponse{Content: m.reply()}, nil
}

func (m *recordingSummaryChat) ChatStream(
	_ context.Context, _ []chat.Message, opts *chat.ChatOptions,
) (<-chan types.StreamResponse, error) {
	m.streamCalls = append(m.streamCalls, opts)
	reply := m.reply()
	m.streamCallIdx++

	out := make(chan types.StreamResponse, 4)
	go func() {
		defer close(out)

		if m.thinking != "" {
			// A vendor that streams reasoning first must not leak it into the JSON.
			out <- types.StreamResponse{ResponseType: types.ResponseTypeThinking, Content: m.thinking}
		}

		out <- types.StreamResponse{ResponseType: types.ResponseTypeAnswer, Content: reply}
		out <- types.StreamResponse{ResponseType: types.ResponseTypeAnswer, Done: true}
	}()

	return out, nil
}

func (m *recordingSummaryChat) reply() string {
	index := m.streamCallIdx
	if len(m.script) == 0 {
		return validRecordingSummaryJSON
	}
	if index >= len(m.script) {
		index = len(m.script) - 1
	}

	return m.script[index]
}

const validRecordingSummaryJSON = `{
	"title": "客户拜访：预算与下一步",
	"tldr": "客户预算 80 万，先做试点。",
	"key_points": [{"text": "客户最在意实施周期", "start_ms": 12000}],
	"decisions": [{"text": "先做 3 个月试点", "start_ms": 60000}],
	"todos": [{"task": "下周五前发试点方案", "owner": "小王", "due": "下周五"}],
	"risks": [],
	"open_questions": ["二期预算是否已批"]
}`

func recordingForSummaryTest() *types.Recording {
	return &types.Recording{
		ID:              "9f3b7c1e-3e77-4f0e-b6b8-8d4ecb1f5a2d",
		Title:           "录音 2026-12-07 10:30",
		DurationSeconds: 600,
		TranscriptText:  "[00:00] 这次预算 80 万，先做试点。[01:00] 下周五前发方案。",
	}
}

func TestGenerateSummaryStreamsWithHighThinking(t *testing.T) {
	model := &recordingSummaryChat{thinking: `{"title":"思考过程里出现的假标题"}`}
	svc := &recordingService{}

	summary, raw, err := svc.generateSummary(context.Background(), model, recordingForSummaryTest())

	require.NoError(t, err)
	require.Empty(t, model.chatCalls, "纪要必须走流式，非流式会关掉思考")
	require.Len(t, model.streamCalls, 1)
	require.Equal(t, api.ReasoningHigh, model.streamCalls[0].ReasoningEffort)
	require.Equal(t, recordingSummaryMaxTokens, model.streamCalls[0].MaxTokens)
	require.Equal(t, 65_536, recordingSummaryMaxTokens)
	require.Equal(t, "客户拜访：预算与下一步", summary.Title)
	require.Equal(t, "qwen3.8-flash", summary.Model)
	require.JSONEq(t, validRecordingSummaryJSON, raw)
}

func TestGenerateSummaryRepairAlsoStreams(t *testing.T) {
	model := &recordingSummaryChat{script: []string{"这不是 JSON", validRecordingSummaryJSON}}
	svc := &recordingService{}

	summary, _, err := svc.generateSummary(context.Background(), model, recordingForSummaryTest())

	require.NoError(t, err)
	require.Len(t, model.streamCalls, 2)
	require.Empty(t, model.chatCalls)
	require.Equal(t, api.ReasoningHigh, model.streamCalls[1].ReasoningEffort)
	require.Equal(t, 0.0, model.streamCalls[1].Temperature, "修复调用保持确定性")
	require.Equal(t, "客户拜访：预算与下一步", summary.Title)
}

func TestGenerateSummaryHonoursEffortOverride(t *testing.T) {
	t.Setenv("RECORDING_SUMMARY_REASONING_EFFORT", "off")
	model := &recordingSummaryChat{}
	svc := &recordingService{}

	_, _, err := svc.generateSummary(context.Background(), model, recordingForSummaryTest())

	require.NoError(t, err)
	require.Len(t, model.streamCalls, 1)
	require.Equal(t, api.ReasoningOff, model.streamCalls[0].ReasoningEffort)
}

func TestGenerateSummaryTemperatureStaysLow(t *testing.T) {
	model := &recordingSummaryChat{}
	svc := &recordingService{}

	_, _, err := svc.generateSummary(context.Background(), model, recordingForSummaryTest())

	require.NoError(t, err)
	require.Equal(t, 0.2, model.streamCalls[0].Temperature)
}
