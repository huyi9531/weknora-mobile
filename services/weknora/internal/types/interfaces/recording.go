package interfaces

import (
	"context"
	"mime/multipart"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/hibiken/asynq"
)

// RecordingRepository persists recordings and their knowledge-base exports.
// Every method is scoped by tenant and owner; there is no cross-user read path.
type RecordingRepository interface {
	CreateIfAbsent(ctx context.Context, recording *types.Recording) (*types.Recording, bool, error)
	GetOwned(ctx context.Context, tenantID uint64, creatorID, id string) (*types.Recording, error)
	ListOwned(ctx context.Context, tenantID uint64, creatorID, cursor string, limit int) ([]*types.Recording, string, error)
	UpdateStatusCAS(ctx context.Context, tenantID uint64, id, from, to string) (bool, error)
	UpdateTranscript(ctx context.Context, tenantID uint64, id, text, provider string, segments types.JSON) error
	UpdateSummary(ctx context.Context, tenantID uint64, id string, summary types.JSON, raw, model string, generatedAt time.Time) error
	UpdateTitleAndSummary(ctx context.Context, tenantID uint64, creatorID, id, title string, summary types.JSON) (*types.Recording, error)
	UpdateGeneratedTitle(ctx context.Context, tenantID uint64, id, expectedTitle, title string) error
	MarkFailed(ctx context.Context, tenantID uint64, id, stage, code, message string) error
	Delete(ctx context.Context, tenantID uint64, creatorID, id string) error
	ListExpired(ctx context.Context, before time.Time, limit int) ([]*types.Recording, error)

	GetExport(ctx context.Context, tenantID uint64, recordingID, kbID string) (*types.RecordingExport, error)
	CreateExport(ctx context.Context, export *types.RecordingExport) error
	UpdateExport(ctx context.Context, export *types.RecordingExport) error
	ListExports(ctx context.Context, tenantID uint64, recordingID string) ([]*types.RecordingExport, error)
}

// RecordingService owns the recording lifecycle. The HTTP and worker layers
// share it; handlers must not call ASR or chat models directly.
type RecordingService interface {
	Create(ctx context.Context, tenantID uint64, creatorID string, file *multipart.FileHeader, meta types.RecordingCreateMeta) (*types.Recording, error)
	Get(ctx context.Context, tenantID uint64, creatorID, id string) (*types.Recording, error)
	List(ctx context.Context, tenantID uint64, creatorID, cursor string, limit int) ([]*types.Recording, string, error)
	Patch(ctx context.Context, tenantID uint64, creatorID, id, title string, summary *types.RecordingSummary) (*types.Recording, error)
	Retry(ctx context.Context, tenantID uint64, creatorID, id, stage string) error
	SaveToKB(ctx context.Context, tenantID uint64, creatorID, id, kbID string, opts types.RecordingSaveOptions) (*types.RecordingExport, error)
	Delete(ctx context.Context, tenantID uint64, creatorID, id string) error

	ProcessTranscribe(ctx context.Context, task *asynq.Task) error
	ProcessSummarize(ctx context.Context, task *asynq.Task) error
	CleanupExpired(ctx context.Context) error
}
