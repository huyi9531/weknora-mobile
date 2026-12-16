package types

import (
	"encoding/json"
	"time"

	"gorm.io/gorm"
)

// Recording statuses are the server-side states of one recording document.
// The client maps transcribing/summarizing to a single "正在整理" state.
const (
	RecordingStatusTranscribing = "transcribing"
	RecordingStatusSummarizing  = "summarizing"
	RecordingStatusReady        = "ready"
	RecordingStatusArchived     = "archived"
	RecordingStatusFailed       = "failed"
)

// Recording error codes are stable, client-visible identifiers. ErrorMessage
// is the human-readable counterpart and must not contain transcript/summary.
const (
	RecordingErrorNoSpeech          = "no_speech"
	RecordingErrorASRFailed         = "asr_failed"
	RecordingErrorSummaryFailed     = "summary_failed"
	RecordingErrorSummaryInvalid    = "summary_invalid_json"
	RecordingErrorTooLong           = "recording_too_long"
	RecordingErrorFileTooLarge      = "file_too_large"
	RecordingErrorUnsupportedFormat = "unsupported_format"
	RecordingErrorKBSaveFailed      = "kb_save_failed"
)

const (
	// RecordingMaxDurationSeconds mirrors the PRD's long-recording ceiling (12 hours).
	// The earlier 2 h P0 cap rejected real multi-hour meetings at upload time.
	RecordingMaxDurationSeconds = 12 * 60 * 60
	// RecordingMaxFileSizeBytes is the P0 upload limit (128 MiB).
	RecordingMaxFileSizeBytes = 128 << 20
	// RecordingDraftTTL is how long an unarchived recording remains on the server.
	RecordingDraftTTL = 24 * time.Hour
)

// Recording is one recorded conversation owned by a single user. It is
// deliberately separate from session-scoped TemporaryDocument: a recording is
// a first-class product object with its own transcript, summary and exports.
type Recording struct {
	ID                 string         `json:"id" gorm:"type:varchar(36);primaryKey"`
	TenantID           uint64         `json:"tenant_id" gorm:"not null;index:idx_recordings_owner,priority:1"`
	CreatorID          string         `json:"creator_id" gorm:"type:varchar(128);not null;index:idx_recordings_owner,priority:2"`
	Title              string         `json:"title" gorm:"type:varchar(255);not null;default:''"`
	Status             string         `json:"status" gorm:"type:varchar(20);not null;index"`
	Source             string         `json:"source" gorm:"type:varchar(20);not null;default:'card'"`
	DeviceID           string         `json:"device_id" gorm:"type:varchar(128);not null;default:''"`
	CardSN             string         `json:"card_sn" gorm:"type:varchar(64);not null;default:''"`
	DurationSeconds    int            `json:"duration_seconds" gorm:"not null;default:0"`
	FileName           string         `json:"file_name" gorm:"type:varchar(1024);not null;default:''"`
	MimeType           string         `json:"mime_type" gorm:"type:varchar(255);not null;default:''"`
	FileSize           int64          `json:"file_size" gorm:"not null;default:0"`
	ResourceRef        string         `json:"-" gorm:"type:text;not null;default:''"`
	TranscriptText     string         `json:"-" gorm:"type:text"`
	TranscriptSegments JSON           `json:"-" gorm:"type:jsonb;not null;default:'[]'"`
	TranscriptProvider string         `json:"-" gorm:"type:varchar(128);not null;default:''"`
	SummaryJSON        JSON           `json:"-" gorm:"type:jsonb"`
	SummaryRaw         string         `json:"-" gorm:"type:text"`
	SummaryModel       string         `json:"-" gorm:"type:varchar(128);not null;default:''"`
	SummaryGeneratedAt *time.Time     `json:"-" gorm:"type:timestamptz"`
	ErrorStage         string         `json:"-" gorm:"type:varchar(20);not null;default:''"`
	ErrorCode          string         `json:"-" gorm:"type:varchar(64);not null;default:''"`
	ErrorMessage       string         `json:"-" gorm:"type:text"`
	ExpiresAt          time.Time      `json:"-" gorm:"not null;index"`
	CreatedAt          time.Time      `json:"created_at"`
	UpdatedAt          time.Time      `json:"updated_at"`
	DeletedAt          gorm.DeletedAt `json:"-" gorm:"index"`
	// Exports is populated by the service when reading one recording; it is
	// never persisted on the recordings row.
	Exports []RecordingExport `json:"-" gorm:"-"`
}

func (Recording) TableName() string { return "recordings" }

func (r *Recording) BeforeCreate(_ *gorm.DB) error {
	if len(r.TranscriptSegments) == 0 {
		r.TranscriptSegments = JSON(`[]`)
	}
	return nil
}

// RecordingSummaryPoint is a key point, decision or risk with an optional
// source timestamp and quote. Empty fields are omitted by the JSON encoding.
type RecordingSummaryPoint struct {
	Text     string `json:"text"`
	StartMs  int64  `json:"start_ms,omitempty"`
	EndMs    int64  `json:"end_ms,omitempty"`
	Evidence string `json:"evidence,omitempty"`
}

// RecordingSummaryTodo is deliberately text-only in P0: no task IDs, no owner
// picker and no completion checkbox.
type RecordingSummaryTodo struct {
	Task     string `json:"task"`
	Owner    string `json:"owner,omitempty"`
	Due      string `json:"due,omitempty"`
	StartMs  int64  `json:"start_ms,omitempty"`
	Evidence string `json:"evidence,omitempty"`
}

// RecordingSummary is the fixed P0 summary schema. There is one template and
// no confidence field.
type RecordingSummary struct {
	Title         string                  `json:"title"`
	TLDR          string                  `json:"tldr"`
	KeyPoints     []RecordingSummaryPoint `json:"key_points"`
	Decisions     []RecordingSummaryPoint `json:"decisions,omitempty"`
	Todos         []RecordingSummaryTodo  `json:"todos,omitempty"`
	Risks         []RecordingSummaryPoint `json:"risks,omitempty"`
	OpenQuestions []string                `json:"open_questions,omitempty"`
	GeneratedAt   string                  `json:"generated_at,omitempty"`
	Model         string                  `json:"model,omitempty"`
}

type RecordingTranscriptSegment struct {
	StartMs int64  `json:"start_ms"`
	EndMs   int64  `json:"end_ms"`
	Text    string `json:"text"`
}

type RecordingTranscript struct {
	Text     string                       `json:"text"`
	Provider string                       `json:"provider,omitempty"`
	Segments []RecordingTranscriptSegment `json:"segments"`
}

type RecordingExport struct {
	ID               string    `json:"id" gorm:"type:varchar(36);primaryKey"`
	TenantID         uint64    `json:"-" gorm:"not null;index:idx_recording_exports_owner,priority:1"`
	RecordingID      string    `json:"recording_id" gorm:"type:varchar(36);not null;uniqueIndex:uq_recording_export,priority:1"`
	KnowledgeBaseID  string    `json:"knowledge_base_id" gorm:"type:varchar(36);not null;uniqueIndex:uq_recording_export,priority:2"`
	KnowledgeID      string    `json:"knowledge_id" gorm:"type:varchar(36);not null;default:''"`
	AudioKnowledgeID string    `json:"audio_knowledge_id,omitempty" gorm:"type:varchar(36);not null;default:''"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

func (RecordingExport) TableName() string { return "recording_exports" }

// RecordingTaskPayload is the asynq payload for both transcription and
// summarization. CreatorID is carried so the worker can rebuild the same
// ownership context as the HTTP request.
type RecordingTaskPayload struct {
	TenantID    uint64 `json:"tenant_id"`
	CreatorID   string `json:"creator_id"`
	RecordingID string `json:"recording_id"`
}

// RecordingClient is the API shape. It never exposes ResourceRef or the raw
// model output.
type RecordingClient struct {
	ID              string                `json:"id"`
	Title           string                `json:"title"`
	Status          string                `json:"status"`
	Source          string                `json:"source"`
	DeviceID        string                `json:"device_id,omitempty"`
	DurationSeconds int                   `json:"duration_seconds"`
	FileName        string                `json:"file_name"`
	MimeType        string                `json:"mime_type"`
	FileSize        int64                 `json:"file_size"`
	Transcript      *RecordingTranscript  `json:"transcript,omitempty"`
	Summary         *RecordingSummary     `json:"summary,omitempty"`
	Exports         []RecordingExport     `json:"exports"`
	Error           *RecordingClientError `json:"error,omitempty"`
	CreatedAt       time.Time             `json:"created_at"`
	UpdatedAt       time.Time             `json:"updated_at"`
}

type RecordingClientError struct {
	Stage   string `json:"stage,omitempty"`
	Code    string `json:"code"`
	Message string `json:"message,omitempty"`
}

// ToClient converts a recording to its API shape, including decoded segments
// and summary. Malformed JSON is treated as absent rather than leaking raw
// model output.
func (r *Recording) ToClient() *RecordingClient {
	if r == nil {
		return nil
	}
	out := &RecordingClient{
		ID: r.ID, Title: r.Title, Status: r.Status, Source: r.Source,
		DeviceID: r.DeviceID, DurationSeconds: r.DurationSeconds,
		FileName: r.FileName, MimeType: r.MimeType, FileSize: r.FileSize,
		Exports: append([]RecordingExport{}, r.Exports...), CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
	if r.TranscriptText != "" || len(r.TranscriptSegments) > 0 {
		segments := make([]RecordingTranscriptSegment, 0)
		if len(r.TranscriptSegments) > 0 {
			_ = json.Unmarshal(r.TranscriptSegments, &segments)
		}
		out.Transcript = &RecordingTranscript{
			Text: r.TranscriptText, Provider: r.TranscriptProvider, Segments: segments,
		}
	}
	if len(r.SummaryJSON) > 0 {
		var summary RecordingSummary
		if json.Unmarshal(r.SummaryJSON, &summary) == nil {
			out.Summary = &summary
		}
	}
	if r.Status == RecordingStatusFailed && r.ErrorCode != "" {
		out.Error = &RecordingClientError{Stage: r.ErrorStage, Code: r.ErrorCode, Message: r.ErrorMessage}
	}
	return out
}

// RecordingCreateMeta is the multipart metadata supplied alongside the audio.
type RecordingCreateMeta struct {
	ID              string
	Title           string
	DurationSeconds int
	Source          string
	DeviceID        string
	// CardSN is the recording card serial. Card-sourced uploads must carry it
	// (or the MAC in DeviceID) and pass the ownership check.
	CardSN string
}

// RecordingSaveOptions controls what is written into the knowledge base.
// P0 defaults to summary + transcript and no audio.
type RecordingSaveOptions struct {
	IncludeTranscript bool
	IncludeAudio      bool
}
