package types

import "time"

// CardBinding is the server-side owner of one recording card.
//
// The phone keeps a local copy ({name,address,sn}) so the card still works
// offline, but this row is the authority: it survives a reinstall, follows the
// account across devices, and is what the pre-connection admission check and the
// upload ownership check both read.
//
// SN is nullable because some firmware never answers `getSn()`; ownership is
// keyed on SN when present and falls back to the BLE MAC otherwise.
type CardBinding struct {
	ID            string    `json:"id" gorm:"type:varchar(36);primaryKey"`
	SN            *string   `json:"sn" gorm:"type:varchar(64);uniqueIndex:uq_card_bindings_sn"`
	MAC           string    `json:"mac" gorm:"type:varchar(32);not null;uniqueIndex:uq_card_bindings_mac"`
	DeviceName    string    `json:"device_name" gorm:"type:varchar(128);not null;default:''"`
	OwnerUserID   string    `json:"-" gorm:"type:varchar(128);not null;index:idx_card_bindings_owner"`
	OwnerTenantID uint64    `json:"-" gorm:"not null"`
	BoundAt       time.Time `json:"bound_at" gorm:"not null"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

func (CardBinding) TableName() string { return "card_bindings" }

// CardBindingState is the only thing the lookup endpoint may reveal. It must
// never carry owner identity: the endpoint is enumerable by mac/sn, so "other"
// has to stay anonymous.
type CardBindingState string

const (
	CardStateMine    CardBindingState = "mine"
	CardStateOther   CardBindingState = "other"
	CardStateUnbound CardBindingState = "unbound"
)

// Card binding error messages are stable, client-visible identifiers.
const (
	CardErrBoundToOther = "card_bound_to_other"
	CardErrNotOwner     = "card_not_owner"
	CardErrNotBound     = "card_not_bound"
	CardErrMissingID    = "card_missing_identifier"
)
