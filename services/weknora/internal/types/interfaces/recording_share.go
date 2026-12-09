package interfaces

import (
	"context"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
)

// RecordingShareRepository persists share snapshots.
//
// There is no cross-user read path: every management query is scoped by
// (tenant_id, creator_id), and the only unscoped lookup is GetByToken, which is
// the public read path itself.
type RecordingShareRepository interface {
	Create(ctx context.Context, share *types.RecordingShare) error
	GetByToken(ctx context.Context, token string) (*types.RecordingShare, error)
	// GetActiveByRecording returns the one live share for a recording, or nil.
	// It backs the idempotent create: tapping "share" twice must not mint a
	// second capability for the same content.
	GetActiveByRecording(
		ctx context.Context, tenantID uint64, creatorID, recordingID string, now time.Time,
	) (*types.RecordingShare, error)
	// Revoke flips revoked_at. false means "no such row for this owner", which
	// the service turns into the same 404 an unknown id produces.
	Revoke(ctx context.Context, tenantID uint64, creatorID, id string, now time.Time) (bool, error)
	Touch(ctx context.Context, id string, now time.Time) error
}

// RecordingShareService owns share snapshots. Links are anonymous by design —
// the token is the credential — so nothing here may require a session.
type RecordingShareService interface {
	// Create snapshots a recording and returns the live link, reusing an
	// existing unrevoked one for the same recording.
	Create(
		ctx context.Context, tenantID uint64, creatorID string, in types.RecordingShareInput,
	) (*types.RecordingShare, error)
	List(ctx context.Context, tenantID uint64, creatorID, recordingID string) ([]*types.RecordingShare, error)
	Revoke(ctx context.Context, tenantID uint64, creatorID, id string) error
	// Resolve returns nil (and no error) when the token is unknown, revoked or
	// expired: the public surface must not distinguish those cases.
	Resolve(ctx context.Context, token string) (*types.RecordingShare, error)
	// AllowRead is the read budget for the public surface, keyed per
	// (token, client). Invalid tokens consume budget too, so hammering an
	// unknown token cannot be used to probe.
	AllowRead(ctx context.Context, token, clientIP string) bool
	// Touch records a read. Best effort: a failed write must not fail a read.
	Touch(ctx context.Context, id string)
	// RenderPage renders the standalone HTML page for people. publicBase is the
	// scheme+host the reader used, so the .md link printed in the footer stays
	// absolute without hard-coding a host or the API's mount prefix.
	RenderPage(share *types.RecordingShare, publicBase string) ([]byte, error)
}
