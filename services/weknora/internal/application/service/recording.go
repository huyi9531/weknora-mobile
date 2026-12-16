package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/logger"
	"github.com/Tencent/WeKnora/internal/models/api"
	"github.com/Tencent/WeKnora/internal/models/asr"
	"github.com/Tencent/WeKnora/internal/models/chat"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	secutils "github.com/Tencent/WeKnora/internal/utils"
	"github.com/google/uuid"
	"github.com/hibiken/asynq"
)

const (
	recordingSummaryPromptVersion = "recording_summary_v1"
	// 64k covers the JSON plus whatever the model spends thinking before it
	// answers; the model's own output ceiling is 131072.
	recordingSummaryMaxTokens = 65_536
	// Thinking adds latency on top of ASR-length transcripts. Multi-hour
	// recordings can push the summary past the old 30 minutes, so leave a
	// comfortable ceiling while keeping the task bounded.
	recordingSummaryTimeout = 60 * time.Minute
	// Default thinking level for the summary call. qwen3.8 maps "high" to its
	// vendor value "medium"; raise it with the override below if needed.
	recordingSummaryDefaultEffort = api.ReasoningHigh
	// recordingSummaryEffortEnv overrides the level per deployment: empty keeps
	// the default, "off" disables thinking, any graded level is accepted.
	recordingSummaryEffortEnv = "RECORDING_SUMMARY_REASONING_EFFORT"
)

var recordingExtensions = map[string]struct{}{
	".ogg": {}, ".m4a": {}, ".mp3": {}, ".wav": {}, ".flac": {}, ".aac": {},
}

type recordingService struct {
	repo         interfaces.RecordingRepository
	files        interfaces.FileService
	models       interfaces.ModelService
	tenants      interfaces.TenantService
	kbs          interfaces.KnowledgeBaseService
	knowledge    interfaces.KnowledgeService
	taskEnqueuer interfaces.TaskEnqueuer
}

func NewRecordingService(
	repo interfaces.RecordingRepository,
	files interfaces.FileService,
	models interfaces.ModelService,
	tenants interfaces.TenantService,
	kbs interfaces.KnowledgeBaseService,
	knowledge interfaces.KnowledgeService,
	taskEnqueuer interfaces.TaskEnqueuer,
) interfaces.RecordingService {
	return &recordingService{
		repo: repo, files: files, models: models, tenants: tenants,
		kbs: kbs, knowledge: knowledge, taskEnqueuer: taskEnqueuer,
	}
}

func (s *recordingService) Create(
	ctx context.Context, tenantID uint64, creatorID string,
	file *multipart.FileHeader, meta types.RecordingCreateMeta,
) (*types.Recording, error) {
	if tenantID == 0 || strings.TrimSpace(creatorID) == "" {
		return nil, werrors.NewUnauthorizedError("Unauthorized")
	}
	if file == nil {
		return nil, werrors.NewBadRequestError("audio file is required")
	}
	id := strings.TrimSpace(meta.ID)
	if id == "" {
		return nil, werrors.NewBadRequestError("recording id is required")
	}
	if _, err := uuid.Parse(id); err != nil {
		return nil, werrors.NewBadRequestError("recording id must be a UUID")
	}
	if meta.DurationSeconds < 0 {
		meta.DurationSeconds = 0
	}
	if meta.DurationSeconds > types.RecordingMaxDurationSeconds {
		logger.Warnf(ctx, "recording create rejected: tenant=%d id=%s reason=duration duration=%d limit=%d",
			tenantID, id, meta.DurationSeconds, types.RecordingMaxDurationSeconds)
		return nil, werrors.NewValidationError("当前版本支持 12 小时内的录音")
	}
	if file.Size <= 0 || file.Size > types.RecordingMaxFileSizeBytes {
		logger.Warnf(ctx, "recording create rejected: tenant=%d id=%s reason=size size=%d limit=%d",
			tenantID, id, file.Size, types.RecordingMaxFileSizeBytes)
		return nil, werrors.NewValidationError("录音文件不能超过 128MB")
	}
	fileName, err := safeRecordingFileName(file.Filename)
	if err != nil {
		return nil, werrors.NewBadRequestError(err.Error())
	}
	ext := strings.ToLower(filepath.Ext(fileName))
	if _, ok := recordingExtensions[ext]; !ok {
		logger.Warnf(ctx, "recording create rejected: tenant=%d id=%s reason=format ext=%s", tenantID, id, ext)
		return nil, werrors.NewValidationError("不支持的录音格式")
	}

	existing, err := s.repo.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil {
		return nil, err
	}
	if existing != nil {
		logger.Infof(ctx, "recording create duplicate: tenant=%d id=%s status=%s", tenantID, id, existing.Status)
		return existing, nil
	}

	resourceRef, err := s.files.SaveFile(ctx, file, tenantID, id)
	if err != nil {
		logger.Errorf(ctx, "recording upload failed: tenant=%d id=%s err=%v", tenantID, id, err)
		return nil, werrors.NewInternalServerError("录音保存失败")
	}

	now := time.Now().UTC()
	source := strings.TrimSpace(meta.Source)
	if source != "upload" {
		source = "card"
	}
	title := strings.TrimSpace(meta.Title)
	if title == "" {
		title = "录音 " + now.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02 15:04")
	}
	recording := &types.Recording{
		ID: id, TenantID: tenantID, CreatorID: creatorID,
		Title: title, Status: types.RecordingStatusTranscribing,
		Source: source, DeviceID: strings.TrimSpace(meta.DeviceID),
		CardSN: strings.TrimSpace(meta.CardSN),
		DurationSeconds: meta.DurationSeconds,
		FileName:        fileName, MimeType: file.Header.Get("Content-Type"),
		FileSize: file.Size, ResourceRef: resourceRef,
		TranscriptSegments: types.JSON(`[]`),
		ExpiresAt:          now.Add(types.RecordingDraftTTL),
		CreatedAt:          now, UpdatedAt: now,
	}
	if recording.MimeType == "" {
		recording.MimeType = mimeTypeForRecording(ext)
	}
	created, inserted, err := s.repo.CreateIfAbsent(ctx, recording)
	if err != nil {
		_ = s.files.DeleteFile(ctx, resourceRef)
		return nil, err
	}
	if !inserted {
		// A retry of the same client-generated id is idempotent; remove the
		// duplicate upload rather than leaking an orphan object.
		_ = s.files.DeleteFile(ctx, resourceRef)
		return created, nil
	}
	logger.Infof(ctx, "recording created: tenant=%d id=%s source=%s duration=%ds size=%d ext=%s",
		tenantID, id, source, meta.DurationSeconds, file.Size, ext)
	if err := s.enqueueTranscribe(ctx, tenantID, creatorID, id); err != nil {
		_ = s.repo.MarkFailed(ctx, tenantID, id, "asr", types.RecordingErrorASRFailed, "录音整理任务排队失败")
		logger.Errorf(ctx, "recording enqueue failed: id=%s err=%v", id, err)
		return created, werrors.NewInternalServerError("录音整理任务排队失败")
	}
	return created, nil
}

func (s *recordingService) Get(
	ctx context.Context, tenantID uint64, creatorID, id string,
) (*types.Recording, error) {
	recording, err := s.repo.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil {
		return nil, err
	}
	if recording == nil {
		return nil, werrors.NewNotFoundError("录音不存在")
	}
	exports, err := s.repo.ListExports(ctx, tenantID, id)
	if err != nil {
		return nil, err
	}
	recording.Exports = make([]types.RecordingExport, 0, len(exports))
	for _, export := range exports {
		if export != nil {
			recording.Exports = append(recording.Exports, *export)
		}
	}
	return recording, nil
}

func (s *recordingService) List(
	ctx context.Context, tenantID uint64, creatorID, cursor string, limit int,
) ([]*types.Recording, string, error) {
	return s.repo.ListOwned(ctx, tenantID, creatorID, cursor, limit)
}

func (s *recordingService) Patch(
	ctx context.Context, tenantID uint64, creatorID, id, title string, summary *types.RecordingSummary,
) (*types.Recording, error) {
	recording, err := s.repo.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil {
		return nil, err
	}
	if recording == nil {
		return nil, werrors.NewNotFoundError("录音不存在")
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = recording.Title
	}
	if utf8.RuneCountInString(title) > 255 {
		return nil, werrors.NewValidationError("标题过长")
	}
	var encoded types.JSON
	if summary != nil {
		normalized, err := normalizeRecordingSummary(*summary, recording.DurationSeconds)
		if err != nil {
			return nil, werrors.NewValidationError(err.Error())
		}
		normalized.Model = recording.SummaryModel
		normalized.GeneratedAt = recordingSummaryGeneratedAt(recording)
		raw, err := json.Marshal(normalized)
		if err != nil {
			return nil, err
		}
		encoded = types.JSON(raw)
	}
	updated, err := s.repo.UpdateTitleAndSummary(ctx, tenantID, creatorID, id, title, encoded)
	if err != nil {
		return nil, err
	}
	if updated == nil {
		return nil, werrors.NewNotFoundError("录音不存在")
	}
	return s.Get(ctx, tenantID, creatorID, id)
}

func (s *recordingService) Retry(
	ctx context.Context, tenantID uint64, creatorID, id, stage string,
) error {
	recording, err := s.repo.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil {
		return err
	}
	if recording == nil {
		return werrors.NewNotFoundError("录音不存在")
	}
	stage = strings.ToLower(strings.TrimSpace(stage))
	switch stage {
	case "transcribe":
		if recording.TranscriptText != "" {
			stage = "summarize"
		}
	case "summarize":
		if recording.TranscriptText == "" {
			stage = "transcribe"
		}
	default:
		return werrors.NewBadRequestError("stage must be transcribe or summarize")
	}
	logger.Infof(ctx, "recording retry: tenant=%d id=%s stage=%s status=%s",
		tenantID, id, stage, recording.Status)
	switch stage {
	case "transcribe":
		if !recordingStatus(recording.Status, types.RecordingStatusFailed, types.RecordingStatusTranscribing) {
			return werrors.NewBadRequestError("当前录音状态不能重新转写")
		}
		if _, err := s.repo.UpdateStatusCAS(ctx, tenantID, id, recording.Status, types.RecordingStatusTranscribing); err != nil {
			return err
		}
		return s.enqueueTranscribe(ctx, tenantID, creatorID, id)
	case "summarize":
		if recording.TranscriptText == "" {
			return werrors.NewBadRequestError("还没有逐字稿")
		}
		if !recordingStatus(recording.Status, types.RecordingStatusFailed, types.RecordingStatusSummarizing) {
			return werrors.NewBadRequestError("当前录音状态不能重新整理")
		}
		if _, err := s.repo.UpdateStatusCAS(ctx, tenantID, id, recording.Status, types.RecordingStatusSummarizing); err != nil {
			return err
		}
		return s.enqueueSummarize(ctx, tenantID, creatorID, id)
	default:
		return werrors.NewBadRequestError("未知的整理阶段")
	}
}

func (s *recordingService) SaveToKB(
	ctx context.Context, tenantID uint64, creatorID, id, kbID string,
	opts types.RecordingSaveOptions,
) (*types.RecordingExport, error) {
	recording, err := s.Get(ctx, tenantID, creatorID, id)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(kbID) == "" {
		return nil, werrors.NewBadRequestError("knowledge_base_id is required")
	}
	if opts.IncludeAudio {
		return nil, werrors.NewValidationError("当前版本暂不支持把音频保存到知识库")
	}
	if !recordingHasSummary(recording) && strings.TrimSpace(recording.TranscriptText) == "" {
		return nil, werrors.NewBadRequestError("还没有可保存的内容")
	}
	if _, err := s.kbs.GetKnowledgeBaseByID(ctx, kbID); err != nil {
		return nil, err
	}
	content := renderRecordingMarkdown(recording, opts.IncludeTranscript)
	title := recording.Title
	if title == "" {
		title = "录音纪要"
	}
	payload := &types.ManualKnowledgePayload{
		Title: title, Content: content, Status: types.ManualKnowledgeStatusPublish,
		Channel: "recording",
	}

	export, err := s.repo.GetExport(ctx, tenantID, id, kbID)
	if err != nil {
		return nil, err
	}
	if export != nil && export.KnowledgeID != "" {
		if _, err := s.knowledge.UpdateManualKnowledge(ctx, export.KnowledgeID, payload); err != nil {
			return nil, werrors.NewInternalServerError("保存到知识库失败")
		}
		export.UpdatedAt = time.Now().UTC()
		if err := s.repo.UpdateExport(ctx, export); err != nil {
			return nil, err
		}
	} else {
		knowledge, err := s.knowledge.CreateKnowledgeFromManual(ctx, kbID, payload, "recording")
		if err != nil {
			return nil, werrors.NewInternalServerError("保存到知识库失败")
		}
		export = &types.RecordingExport{
			TenantID: tenantID, RecordingID: id, KnowledgeBaseID: kbID,
			KnowledgeID: knowledge.ID, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		}
		if err := s.repo.CreateExport(ctx, export); err != nil {
			return nil, err
		}
	}
	if recording.Status == types.RecordingStatusReady {
		_, _ = s.repo.UpdateStatusCAS(ctx, tenantID, id, types.RecordingStatusReady, types.RecordingStatusArchived)
	}
	return export, nil
}

func (s *recordingService) Delete(
	ctx context.Context, tenantID uint64, creatorID, id string,
) error {
	recording, err := s.repo.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil {
		return err
	}
	if recording == nil {
		return werrors.NewNotFoundError("录音不存在")
	}
	if recording.ResourceRef != "" {
		if err := s.files.DeleteFile(ctx, recording.ResourceRef); err != nil {
			logger.Warnf(ctx, "recording file delete failed: id=%s err=%v", id, err)
		}
	}
	if err := s.repo.Delete(ctx, tenantID, creatorID, id); err != nil {
		return err
	}
	logger.Infof(ctx, "recording deleted: tenant=%d id=%s", tenantID, id)
	return nil
}

func (s *recordingService) ProcessTranscribe(ctx context.Context, task *asynq.Task) error {
	var payload types.RecordingTaskPayload
	if err := json.Unmarshal(task.Payload(), &payload); err != nil {
		return fmt.Errorf("decode recording transcribe task: %w", err)
	}
	ctx = recordingWorkerContext(ctx, payload)
	recording, err := s.repo.GetOwned(ctx, payload.TenantID, payload.CreatorID, payload.RecordingID)
	if err != nil {
		return err
	}
	if recording == nil || recording.Status != types.RecordingStatusTranscribing {
		return nil
	}
	startedAt := time.Now()
	logger.Infof(ctx, "recording transcribe start: tenant=%d id=%s duration=%ds size=%d",
		payload.TenantID, recording.ID, recording.DurationSeconds, recording.FileSize)
	model, err := s.resolveASRModel(ctx, payload.TenantID)
	if err != nil || model == nil {
		logger.Warnf(ctx, "recording transcribe failed: id=%s reason=no_asr_model err=%v", recording.ID, err)
		_ = s.repo.MarkFailed(ctx, payload.TenantID, payload.RecordingID, "asr",
			types.RecordingErrorASRFailed, "未配置可用的语音识别模型")
		return nil
	}
	file, err := s.files.GetFile(ctx, recording.ResourceRef)
	if err != nil {
		return s.retryOrFail(ctx, payload, "asr", types.RecordingErrorASRFailed, "无法读取录音文件", err)
	}
	defer func() { _ = file.Close() }()

	result, err := transcribeRecording(ctx, model, file, recording.FileSize, recording.FileName)
	if err != nil {
		logger.Errorf(ctx, "recording ASR failed: id=%s err=%v", recording.ID, err)
		return s.retryOrFail(ctx, payload, "asr", types.RecordingErrorASRFailed, "语音转写失败", err)
	}
	if strings.TrimSpace(result.Text) == "" && len(result.Segments) == 0 {
		logger.Warnf(ctx, "recording transcribe empty: id=%s elapsed=%s", recording.ID, time.Since(startedAt))
		_ = s.repo.MarkFailed(ctx, payload.TenantID, payload.RecordingID, "asr",
			types.RecordingErrorNoSpeech, "未识别到语音")
		return nil
	}
	segments := recordingSegments(result.Segments)
	logger.Infof(ctx, "recording transcribe done: tenant=%d id=%s elapsed=%s segments=%d chars=%d",
		payload.TenantID, recording.ID, time.Since(startedAt), len(segments), utf8.RuneCountInString(result.Text))
	encoded, _ := json.Marshal(segments)
	if err := s.repo.UpdateTranscript(ctx, payload.TenantID, payload.RecordingID,
		result.Text, model.GetModelName(), types.JSON(encoded)); err != nil {
		logger.Errorf(ctx, "recording transcript save failed: id=%s err=%v", recording.ID, err)
		return err
	}
	switched, err := s.repo.UpdateStatusCAS(ctx, payload.TenantID, payload.RecordingID,
		types.RecordingStatusTranscribing, types.RecordingStatusSummarizing)
	if err != nil {
		return err
	}
	if !switched {
		return nil
	}
	return s.enqueueSummarize(ctx, payload.TenantID, payload.CreatorID, payload.RecordingID)
}

func (s *recordingService) ProcessSummarize(ctx context.Context, task *asynq.Task) error {
	var payload types.RecordingTaskPayload
	if err := json.Unmarshal(task.Payload(), &payload); err != nil {
		return fmt.Errorf("decode recording summarize task: %w", err)
	}
	ctx = recordingWorkerContext(ctx, payload)
	recording, err := s.repo.GetOwned(ctx, payload.TenantID, payload.CreatorID, payload.RecordingID)
	if err != nil {
		return err
	}
	if recording == nil || recording.Status != types.RecordingStatusSummarizing {
		return nil
	}
	startedAt := time.Now()
	logger.Infof(ctx, "recording summary start: tenant=%d id=%s transcriptChars=%d duration=%ds",
		payload.TenantID, recording.ID, utf8.RuneCountInString(recording.TranscriptText), recording.DurationSeconds)
	model, err := s.resolveChatModel(ctx, payload.TenantID)
	if err != nil || model == nil {
		logger.Warnf(ctx, "recording summary failed: id=%s reason=no_chat_model err=%v", recording.ID, err)
		_ = s.repo.MarkFailed(ctx, payload.TenantID, payload.RecordingID, "summary",
			types.RecordingErrorSummaryFailed, "未配置可用的纪要模型")
		return nil
	}
	summary, raw, err := s.generateSummary(ctx, model, recording)
	if err != nil {
		logger.Errorf(ctx, "recording summary failed: id=%s err=%v", recording.ID, err)
		return s.retryOrFail(ctx, payload, "summary", types.RecordingErrorSummaryFailed, "纪要生成失败", err)
	}
	if summary == nil {
		logger.Warnf(ctx, "recording summary invalid: id=%s elapsed=%s", recording.ID, time.Since(startedAt))
		_ = s.repo.MarkFailed(ctx, payload.TenantID, payload.RecordingID, "summary",
			types.RecordingErrorSummaryInvalid, "纪要格式异常")
		return nil
	}
	encoded, err := json.Marshal(summary)
	if err != nil {
		return err
	}
	generatedAt := time.Now().UTC()
	if err := s.repo.UpdateSummary(ctx, payload.TenantID, payload.RecordingID,
		types.JSON(encoded), raw, model.GetModelName(), generatedAt); err != nil {
		return err
	}
	if summary.Title != "" && isGeneratedRecordingTitle(recording.Title) {
		if err := s.repo.UpdateGeneratedTitle(
			ctx, payload.TenantID, payload.RecordingID, recording.Title, summary.Title,
		); err != nil {
			logger.Warnf(ctx, "recording generated title update failed: id=%s err=%v", recording.ID, err)
		}
	}
	logger.Infof(ctx, "recording summary done: tenant=%d id=%s elapsed=%s model=%s",
		payload.TenantID, recording.ID, time.Since(startedAt), model.GetModelName())
	return nil
}

func (s *recordingService) CleanupExpired(ctx context.Context) error {
	rows, err := s.repo.ListExpired(ctx, time.Now().UTC(), 50)
	if err != nil {
		return err
	}
	if len(rows) > 0 {
		logger.Infof(ctx, "recording cleanup: expired=%d", len(rows))
	}
	for _, recording := range rows {
		if recording == nil {
			continue
		}
		if recording.ResourceRef != "" {
			if err := s.files.DeleteFile(ctx, recording.ResourceRef); err != nil {
				logger.Warnf(ctx, "expired recording file delete failed: id=%s err=%v", recording.ID, err)
			}
		}
		if err := s.repo.Delete(ctx, recording.TenantID, recording.CreatorID, recording.ID); err != nil {
			logger.Warnf(ctx, "expired recording delete failed: id=%s err=%v", recording.ID, err)
		}
	}
	return nil
}

func (s *recordingService) retryOrFail(
	ctx context.Context, payload types.RecordingTaskPayload,
	stage, code, message string, cause error,
) error {
	retry, hasRetry := asynq.GetRetryCount(ctx)
	maxRetry, hasMax := asynq.GetMaxRetry(ctx)
	if hasRetry && hasMax && retry < maxRetry {
		return cause
	}
	_ = s.repo.MarkFailed(ctx, payload.TenantID, payload.RecordingID, stage, code, message)
	return nil
}

func (s *recordingService) resolveASRModel(ctx context.Context, tenantID uint64) (asr.ASR, error) {
	modelID := ""
	if tenant, err := s.tenants.GetTenantByID(ctx, tenantID); err == nil && tenant != nil &&
		tenant.DefaultSettings != nil {
		modelID = strings.TrimSpace(tenant.DefaultSettings.ASRModelID)
	}
	if modelID == "" {
		models, err := s.models.ListModels(ctx)
		if err != nil {
			return nil, err
		}
		if model := types.PickDefaultModel(models, types.ModelTypeASR); model != nil {
			modelID = model.ID
		}
	}
	if modelID == "" {
		return nil, nil
	}
	return s.models.GetASRModel(ctx, modelID)
}

func (s *recordingService) resolveChatModel(ctx context.Context, tenantID uint64) (chat.Chat, error) {
	modelID := ""
	if tenant, err := s.tenants.GetTenantByID(ctx, tenantID); err == nil && tenant != nil &&
		tenant.DefaultSettings != nil {
		modelID = strings.TrimSpace(tenant.DefaultSettings.ChatModelID)
	}
	if modelID == "" {
		models, err := s.models.ListModels(ctx)
		if err != nil {
			return nil, err
		}
		if model := types.PickDefaultModel(models, types.ModelTypeKnowledgeQA); model != nil {
			modelID = model.ID
		}
	}
	if modelID == "" {
		return nil, nil
	}
	return s.models.GetChatModel(ctx, modelID)
}

func (s *recordingService) generateSummary(
	ctx context.Context, model chat.Chat, recording *types.Recording,
) (*types.RecordingSummary, string, error) {
	system, user := buildRecordingSummaryPrompt(recording)
	messages := []chat.Message{
		{Role: "system", Content: system},
		{Role: "user", Content: user},
	}
	// Thinking only happens on the streaming path: the compat layer forces the
	// switch off for non-streaming calls (Qwen3 rejects thinking without
	// stream), so a synchronous Chat() would silently summarize with thinking
	// disabled.
	reasoning := recordingSummaryReasoningEffort(ctx)
	raw, err := collectChatStream(ctx, model, messages, &chat.ChatOptions{
		Temperature: 0.2, MaxTokens: recordingSummaryMaxTokens, ReasoningEffort: reasoning,
	})
	if err != nil {
		return nil, "", err
	}
	summary, parseErr := parseRecordingSummary(raw, recording.DurationSeconds)
	if parseErr == nil {
		summary.Model = model.GetModelName()
		summary.GeneratedAt = time.Now().UTC().Format(time.RFC3339)
		return summary, raw, nil
	}
	// One repair attempt: give the model its own output plus the validation
	// error, but never the unvalidated output to the client.
	repairMessages := append(append([]chat.Message{}, messages...),
		chat.Message{Role: "assistant", Content: raw},
		chat.Message{Role: "user", Content: "上一次输出不能通过校验：" + parseErr.Error() +
			"。请只返回严格 JSON object，不要 markdown 代码围栏，字段与要求不变。"},
	)
	repaired, repairErr := collectChatStream(ctx, model, repairMessages, &chat.ChatOptions{
		Temperature: 0, MaxTokens: recordingSummaryMaxTokens, ReasoningEffort: reasoning,
	})
	if repairErr != nil {
		return nil, raw, parseErr
	}
	summary, parseErr = parseRecordingSummary(repaired, recording.DurationSeconds)
	if parseErr != nil {
		return nil, repaired, parseErr
	}
	summary.Model = model.GetModelName()
	summary.GeneratedAt = time.Now().UTC().Format(time.RFC3339)
	return summary, repaired, nil
}

// recordingSummaryReasoningEffort resolves the thinking level for the summary
// call: the env override when it is a valid level, otherwise the default.
func recordingSummaryReasoningEffort(ctx context.Context) api.ReasoningEffort {
	raw := strings.TrimSpace(os.Getenv(recordingSummaryEffortEnv))
	if raw == "" {
		return recordingSummaryDefaultEffort
	}

	if level := chat.SanitizeReasoningEffort(ctx, raw, recordingSummaryEffortEnv); level != "" {
		return level
	}

	return recordingSummaryDefaultEffort
}

// collectChatStream drains a streaming completion into its answer text.
//
// Thinking chunks are dropped: the caller parses the result as JSON, so
// reasoning text must never be appended. Streaming is also the only mode where
// hybrid thinking models such as qwen3.8 think at all.
func collectChatStream(
	ctx context.Context, model chat.Chat, messages []chat.Message, opts *chat.ChatOptions,
) (string, error) {
	stream, err := model.ChatStream(ctx, messages, opts)
	if err != nil {
		return "", err
	}
	if stream == nil {
		return "", fmt.Errorf("chat stream returned nil channel")
	}

	var answer strings.Builder
	for {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case chunk, ok := <-stream:
			if !ok {
				return answer.String(), nil
			}

			switch chunk.ResponseType {
			case types.ResponseTypeThinking:
				continue
			case types.ResponseTypeError:
				if chunk.Content != "" {
					return "", fmt.Errorf("summary stream: %s", chunk.Content)
				}

				return "", fmt.Errorf("summary stream failed")
			}

			if chunk.Content != "" {
				answer.WriteString(chunk.Content)
			}
		}
	}
}

func (s *recordingService) enqueueTranscribe(ctx context.Context, tenantID uint64, creatorID, id string) error {
	return s.enqueueRecordingTask(ctx, types.TypeRecordingTranscribe, types.QueueChatAttachment,
		tenantID, creatorID, id, asynq.MaxRetry(2), asynq.Timeout(4*time.Hour))
}

func (s *recordingService) enqueueSummarize(ctx context.Context, tenantID uint64, creatorID, id string) error {
	return s.enqueueRecordingTask(ctx, types.TypeRecordingSummarize, types.QueueSummary,
		tenantID, creatorID, id, asynq.MaxRetry(1), asynq.Timeout(recordingSummaryTimeout))
}

func (s *recordingService) enqueueRecordingTask(
	ctx context.Context, taskType, queue string, tenantID uint64, creatorID, id string,
	opts ...asynq.Option,
) error {
	payload, err := json.Marshal(types.RecordingTaskPayload{
		TenantID: tenantID, CreatorID: creatorID, RecordingID: id,
	})
	if err != nil {
		return err
	}
	options := append([]asynq.Option{asynq.Queue(queue)}, opts...)
	_, err = s.taskEnqueuer.Enqueue(asynq.NewTask(taskType, payload), options...)
	return err
}

func recordingWorkerContext(ctx context.Context, payload types.RecordingTaskPayload) context.Context {
	ctx = context.WithValue(ctx, types.TenantIDContextKey, payload.TenantID)
	ctx = context.WithValue(ctx, types.UserIDContextKey, payload.CreatorID)
	return ctx
}

func safeRecordingFileName(fileName string) (string, error) {
	safe, ok := secutils.ValidateInput(fileName)
	if !ok {
		return "", fmt.Errorf("invalid characters in file name")
	}
	base, err := secutils.SafeFileName(safe)
	if err != nil {
		return "", fmt.Errorf("unsafe file name")
	}
	if base == "" || base == "." {
		return "", fmt.Errorf("file name is empty")
	}
	return base, nil
}

func mimeTypeForRecording(ext string) string {
	switch ext {
	case ".ogg":
		return "audio/ogg"
	case ".m4a":
		return "audio/mp4"
	case ".mp3":
		return "audio/mpeg"
	case ".wav":
		return "audio/wav"
	case ".flac":
		return "audio/flac"
	case ".aac":
		return "audio/aac"
	default:
		return "application/octet-stream"
	}
}

func recordingStatus(current string, allowed ...string) bool {
	for _, status := range allowed {
		if current == status {
			return true
		}
	}
	return false
}

func recordingSegments(in []asr.Segment) []types.RecordingTranscriptSegment {
	out := make([]types.RecordingTranscriptSegment, 0, len(in))
	for _, segment := range in {
		text := strings.TrimSpace(segment.Text)
		if text == "" {
			continue
		}
		out = append(out, types.RecordingTranscriptSegment{
			StartMs: max64(int64(segment.Start*1000), 0),
			EndMs:   max64(int64(segment.End*1000), 0),
			Text:    text,
		})
	}
	return out
}

type streamingASR interface {
	TranscribeReader(ctx context.Context, r io.Reader, size int64, fileName string) (*asr.TranscriptionResult, error)
}

func transcribeRecording(
	ctx context.Context, model asr.ASR, file io.Reader, size int64, fileName string,
) (*asr.TranscriptionResult, error) {
	if streamer, ok := model.(streamingASR); ok {
		return streamer.TranscribeReader(ctx, file, size, fileName)
	}
	data, err := io.ReadAll(io.LimitReader(file, types.RecordingMaxFileSizeBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > types.RecordingMaxFileSizeBytes {
		return nil, fmt.Errorf("recording exceeds %d bytes", types.RecordingMaxFileSizeBytes)
	}
	return model.Transcribe(ctx, data, fileName)
}

func recordingSummaryGeneratedAt(recording *types.Recording) string {
	if recording.SummaryGeneratedAt != nil {
		return recording.SummaryGeneratedAt.UTC().Format(time.RFC3339)
	}
	return ""
}
