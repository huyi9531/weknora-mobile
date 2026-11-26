package interfaces

import (
	"context"

	"github.com/Tencent/WeKnora/internal/types"
)

// CardBindingRepository persists the one-account-per-card registry. There is no
// cross-user read path except Lookup, which only reports a state, never a row.
type CardBindingRepository interface {
	GetBySN(ctx context.Context, sn string) (*types.CardBinding, error)
	GetByMAC(ctx context.Context, mac string) (*types.CardBinding, error)
	ListByOwner(ctx context.Context, userID string) ([]*types.CardBinding, error)
	Create(ctx context.Context, binding *types.CardBinding) error
	// Update rewrites sn/mac/name; an empty sn means "leave the serial alone".
	Update(ctx context.Context, id, sn, mac, name string) error
	DeleteByID(ctx context.Context, id string) error
}

// CardBindingService owns card ownership. Handlers must go through it; the
// pre-connection admission check and the upload check both depend on it.
type CardBindingService interface {
	// Lookup reports mine/other/unbound for a MAC. It never returns owner details.
	Lookup(ctx context.Context, userID, mac string) (types.CardBindingState, error)
	// Bind is idempotent for the owner and rejects a card owned by someone else.
	Bind(ctx context.Context, userID string, tenantID uint64, sn, mac, name string) (*types.CardBinding, error)
	// Unbind releases a card for the owner only. Either identifier may name it:
	// SN is preferred, MAC covers firmware that never answers getSn().
	Unbind(ctx context.Context, userID, sn, mac string) error
	List(ctx context.Context, userID string) ([]*types.CardBinding, error)
	// VerifyOwnership enforces ownership at upload time: SN when present, MAC
	// otherwise. A card that is not in the registry is not uploadable.
	VerifyOwnership(ctx context.Context, userID, sn, mac string) error
}
