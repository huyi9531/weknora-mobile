package service

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Tencent/WeKnora/internal/common"
	"github.com/Tencent/WeKnora/internal/types"
)

const recordingSummarySystemPrompt = `你是会议纪要整理助手。只根据用户提供的逐字稿输出结构化 JSON，不编造。

硬性规则：
1. 只使用逐字稿中出现的信息；人名、日期、金额、结论都必须有原文依据。
2. 输出一个 JSON object，不要 markdown 代码围栏，不要解释。
3. 没有明确决定、待办、风险或疑问时，对应数组留空或省略。
4. 没有可提炼的实质要点时，key_points 可以为空数组，不要为了凑数编造。
5. 待办只列明确承诺；“可以考虑”不算待办。负责人/截止不明确就留空，不猜。
6. 关键点、决定尽量带 start_ms/end_ms；没有时间戳就省略。
7. 标题不超过 20 个中文字符；一句话总结不超过 80 个中文字符；正文总计不超过 800 个中文字符。
8. 没有 speaker 数据时不要输出“说话人 1/2”，也不要输出 confidence/置信度。
9. 无有效语音时返回 {"no_speech": true}。
10. 输出字段：
{
  "title": "string",
  "tldr": "string",
  "key_points": [{"text":"string","start_ms":0,"end_ms":0,"evidence":"string"}],
  "decisions": [{"text":"string","start_ms":0,"end_ms":0,"evidence":"string"}],
  "todos": [{"task":"string","owner":"string","due":"string","start_ms":0,"evidence":"string"}],
  "risks": [{"text":"string","start_ms":0,"end_ms":0,"evidence":"string"}],
  "open_questions": ["string"]
}`

func buildRecordingSummaryPrompt(recording *types.Recording) (string, string) {
	var segments []types.RecordingTranscriptSegment
	if len(recording.TranscriptSegments) > 0 {
		_ = json.Unmarshal(recording.TranscriptSegments, &segments)
	}
	var b strings.Builder
	b.WriteString("逐字稿")
	if recording.DurationSeconds > 0 {
		b.WriteString("（录音时长 ")
		b.WriteString(formatRecordingDuration(recording.DurationSeconds))
		b.WriteString("）")
	}
	b.WriteString("：\n")
	if len(segments) > 0 {
		for _, segment := range segments {
			text := strings.TrimSpace(segment.Text)
			if text == "" {
				continue
			}
			b.WriteString("[")
			b.WriteString(formatRecordingTimestamp(segment.StartMs))
			b.WriteString("] ")
			b.WriteString(text)
			b.WriteString("\n")
		}
	} else {
		b.WriteString(recording.TranscriptText)
	}
	return recordingSummarySystemPrompt, b.String()
}

func parseRecordingSummary(raw string, durationSeconds int) (*types.RecordingSummary, error) {
	extracted := common.ExtractBalancedJSON(raw)
	if strings.TrimSpace(extracted) == "" {
		return nil, fmt.Errorf("summary is not a JSON object")
	}
	// Some models still use camelCase for the nested fields. Normalize keys
	// before decoding; text values remain untouched.
	normalizedRaw := strings.NewReplacer(
		`"keyPoints"`, `"key_points"`,
		`"openQuestions"`, `"open_questions"`,
		`"startMs"`, `"start_ms"`,
		`"endMs"`, `"end_ms"`,
		`"generatedAt"`, `"generated_at"`,
	).Replace(extracted)

	var probe struct {
		NoSpeech bool `json:"no_speech"`
	}
	if json.Unmarshal([]byte(normalizedRaw), &probe) == nil && probe.NoSpeech {
		return nil, fmt.Errorf("no speech")
	}
	var summary types.RecordingSummary
	if err := json.Unmarshal([]byte(normalizedRaw), &summary); err != nil {
		return nil, fmt.Errorf("decode summary: %w", err)
	}
	normalized, err := normalizeRecordingSummary(summary, durationSeconds)
	if err != nil {
		return nil, err
	}
	return &normalized, nil
}

func normalizeRecordingSummary(
	summary types.RecordingSummary, durationSeconds int,
) (types.RecordingSummary, error) {
	summary.Title = strings.TrimSpace(summary.Title)
	summary.TLDR = strings.TrimSpace(summary.TLDR)
	if summary.Title == "" {
		return summary, fmt.Errorf("title is required")
	}
	if summary.TLDR == "" {
		return summary, fmt.Errorf("tldr is required")
	}
	summary.Title = recordingTruncateRunes(summary.Title, 20)
	summary.TLDR = recordingTruncateRunes(summary.TLDR, 80)

	summary.KeyPoints = normalizeRecordingPoints(summary.KeyPoints, durationSeconds)
	if summary.KeyPoints == nil {
		summary.KeyPoints = []types.RecordingSummaryPoint{}
	}
	if len(summary.KeyPoints) > 5 {
		summary.KeyPoints = summary.KeyPoints[:5]
	}
	summary.Decisions = normalizeRecordingPoints(summary.Decisions, durationSeconds)
	summary.Risks = normalizeRecordingPoints(summary.Risks, durationSeconds)
	summary.Todos = normalizeRecordingTodos(summary.Todos, durationSeconds)
	summary.OpenQuestions = normalizeRecordingStrings(summary.OpenQuestions, 5)

	if summaryTextRunes(summary) > 800 {
		return summary, fmt.Errorf("summary body exceeds 800 Chinese characters")
	}
	return summary, nil
}

func normalizeRecordingPoints(
	points []types.RecordingSummaryPoint, durationSeconds int,
) []types.RecordingSummaryPoint {
	out := make([]types.RecordingSummaryPoint, 0, len(points))
	maxMs := int64(durationSeconds) * 1000
	for _, point := range points {
		point.Text = strings.TrimSpace(point.Text)
		point.Evidence = strings.TrimSpace(point.Evidence)
		if point.Text == "" {
			continue
		}
		point.StartMs = clampTimestamp(point.StartMs, maxMs)
		point.EndMs = clampTimestamp(point.EndMs, maxMs)
		if point.EndMs < point.StartMs {
			point.EndMs = 0
		}
		out = append(out, point)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeRecordingTodos(
	todos []types.RecordingSummaryTodo, durationSeconds int,
) []types.RecordingSummaryTodo {
	out := make([]types.RecordingSummaryTodo, 0, len(todos))
	maxMs := int64(durationSeconds) * 1000
	for _, todo := range todos {
		todo.Task = strings.TrimSpace(todo.Task)
		todo.Owner = strings.TrimSpace(todo.Owner)
		todo.Due = strings.TrimSpace(todo.Due)
		todo.Evidence = strings.TrimSpace(todo.Evidence)
		if todo.Task == "" {
			continue
		}
		todo.StartMs = clampTimestamp(todo.StartMs, maxMs)
		out = append(out, todo)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeRecordingStrings(in []string, max int) []string {
	out := make([]string, 0, len(in))
	for _, value := range in {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		out = append(out, value)
		if len(out) >= max {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func clampTimestamp(value, maxMs int64) int64 {
	if value < 0 {
		return 0
	}
	if maxMs > 0 && value > maxMs {
		return 0
	}
	return value
}

func summaryTextRunes(summary types.RecordingSummary) int {
	total := utf8.RuneCountInString(summary.Title) + utf8.RuneCountInString(summary.TLDR)
	for _, point := range summary.KeyPoints {
		total += utf8.RuneCountInString(point.Text)
	}
	for _, point := range summary.Decisions {
		total += utf8.RuneCountInString(point.Text)
	}
	for _, todo := range summary.Todos {
		total += utf8.RuneCountInString(todo.Task)
	}
	for _, point := range summary.Risks {
		total += utf8.RuneCountInString(point.Text)
	}
	for _, question := range summary.OpenQuestions {
		total += utf8.RuneCountInString(question)
	}
	return total
}

func recordingTruncateRunes(value string, max int) string {
	if utf8.RuneCountInString(value) <= max {
		return value
	}
	runes := []rune(value)
	return string(runes[:max])
}

func formatRecordingDuration(seconds int) string {
	if seconds < 0 {
		seconds = 0
	}
	return fmt.Sprintf("%02d:%02d", seconds/60, seconds%60)
}

func formatRecordingTimestamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	seconds := ms / 1000
	return fmt.Sprintf("%02d:%02d", seconds/60, seconds%60)
}

func recordingHasSummary(recording *types.Recording) bool {
	if recording == nil || len(recording.SummaryJSON) == 0 {
		return false
	}
	var summary types.RecordingSummary
	return json.Unmarshal(recording.SummaryJSON, &summary) == nil && summary.TLDR != ""
}

func renderRecordingMarkdown(recording *types.Recording, includeTranscript bool) string {
	var summary *types.RecordingSummary
	if recordingHasSummary(recording) {
		var decoded types.RecordingSummary
		if json.Unmarshal(recording.SummaryJSON, &decoded) == nil {
			summary = &decoded
		}
	}
	title := recording.Title
	if title == "" {
		title = "录音纪要"
	}
	var b strings.Builder
	b.WriteString("# 录音纪要：")
	b.WriteString(title)
	b.WriteString("\n\n")
	local := recording.CreatedAt.In(time.FixedZone("CST", 8*3600))
	b.WriteString("- 日期：")
	b.WriteString(local.Format("2006-01-02 15:04"))
	b.WriteString("\n- 时长：")
	b.WriteString(formatRecordingDuration(recording.DurationSeconds))
	b.WriteString("\n- 模板：通用\n- 录音 ID：")
	b.WriteString(recording.ID)
	b.WriteString("\n\n")

	if summary != nil {
		b.WriteString("## 一句话总结\n\n")
		b.WriteString(summary.TLDR)
		if len(summary.KeyPoints) > 0 {
			b.WriteString("\n\n## 要点\n\n")
		}
		for _, point := range summary.KeyPoints {
			b.WriteString("- ")
			b.WriteString(point.Text)
			if point.StartMs > 0 {
				b.WriteString("（")
				b.WriteString(formatRecordingTimestamp(point.StartMs))
				b.WriteString("）")
			}
			b.WriteString("\n")
		}
		writeRecordingPoints(&b, "决定", summary.Decisions)
		writeRecordingPoints(&b, "风险/疑问", summary.Risks)
		if len(summary.Todos) > 0 {
			b.WriteString("\n## 待办\n\n")
			for _, todo := range summary.Todos {
				b.WriteString("- ")
				b.WriteString(todo.Task)
				if todo.Owner != "" {
					b.WriteString("（负责人：")
					b.WriteString(todo.Owner)
					b.WriteString("）")
				}
				if todo.Due != "" {
					b.WriteString("（截止：")
					b.WriteString(todo.Due)
					b.WriteString("）")
				}
				if todo.StartMs > 0 {
					b.WriteString("（")
					b.WriteString(formatRecordingTimestamp(todo.StartMs))
					b.WriteString("）")
				}
				b.WriteString("\n")
			}
		}
	}
	if includeTranscript {
		b.WriteString("\n## 逐字稿\n\n")
		var segments []types.RecordingTranscriptSegment
		_ = json.Unmarshal(recording.TranscriptSegments, &segments)
		if len(segments) > 0 {
			for _, segment := range segments {
				if strings.TrimSpace(segment.Text) == "" {
					continue
				}
				b.WriteString("[")
				b.WriteString(formatRecordingTimestamp(segment.StartMs))
				b.WriteString("] ")
				b.WriteString(strings.TrimSpace(segment.Text))
				b.WriteString("\n")
			}
		} else {
			b.WriteString(recording.TranscriptText)
			b.WriteString("\n")
		}
	}
	return strings.TrimSpace(b.String()) + "\n"
}

func writeRecordingPoints(b *strings.Builder, heading string, points []types.RecordingSummaryPoint) {
	if len(points) == 0 {
		return
	}
	b.WriteString("\n## ")
	b.WriteString(heading)
	b.WriteString("\n\n")
	for _, point := range points {
		b.WriteString("- ")
		b.WriteString(point.Text)
		if point.StartMs > 0 {
			b.WriteString("（")
			b.WriteString(formatRecordingTimestamp(point.StartMs))
			b.WriteString("）")
		}
		b.WriteString("\n")
	}
}

func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

var generatedRecordingTitlePattern = regexp.MustCompile(`^录音 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$`)

func isGeneratedRecordingTitle(title string) bool {
	return generatedRecordingTitlePattern.MatchString(strings.TrimSpace(title))
}
