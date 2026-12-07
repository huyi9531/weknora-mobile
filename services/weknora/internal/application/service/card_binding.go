package service

import (
	"context"
	"strings"
	"time"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/google/uuid"
)

type cardBindingService struct {
	repo interfaces.CardBindingRepository
}

func NewCardBindingService(repo interfaces.CardBindingRepository) interfaces.CardBindingService {
	return &cardBindingService{repo: repo}
}

// normalizeMAC keeps the registry stable across firmware that reports the same
// address in a different case.
// normalizeMAC collapses the spellings a firmware or phone can report for one
// address. The identity key used to be the raw string, so `D1:A1:D6:00:00:01` and
// `d1a1d6000001` became two rows — one per account — and both passed the upload
// ownership check. Migration 000056 canonicalizes the rows written before this.
func normalizeMAC(mac string) string {
	return strings.NewReplacer(":", "", "-", "", ".", "", " ", "").Replace(
		strings.ToUpper(strings.TrimSpace(mac)),
	)
}

// normalizeSN trims the serial. Case is left alone: the firmware's form is stable
// per device, and the MAC check below still blocks a second owner either way.
func normalizeSN(sn string) string {
	return strings.TrimSpace(sn)
}

func (s *cardBindingService) Lookup(
	ctx context.Context, userID, mac string,
) (types.CardBindingState, error) {
	mac = normalizeMAC(mac)
	if mac == "" {
		return "", werrors.NewBadRequestError(types.CardErrMissingID)
	}

	existing, err := s.repo.GetByMAC(ctx, mac)
	if err != nil {
		return "", err
	}

	if existing == nil {
		return types.CardStateUnbound, nil
	}

	if existing.OwnerUserID == userID {
		return types.CardStateMine, nil
	}

	// Never leak who owns it: this endpoint is enumerable by MAC.
	return types.CardStateOther, nil
}

func (s *cardBindingService) Bind(
	ctx context.Context, userID string, tenantID uint64, sn, mac, name string,
) (*types.CardBinding, error) {
	sn = normalizeSN(sn)
	mac = normalizeMAC(mac)

	if sn == "" && mac == "" {
		return nil, werrors.NewBadRequestError(types.CardErrMissingID)
	}

	var (
		bySN  *types.CardBinding
		byMAC *types.CardBinding
		err   error
	)

	// Both identifiers are checked. Looking at only one is how one physical card
	// ended up with two rows: a row keyed on the serial plus a row keyed on the
	// MAC never collided.
	if sn != "" {
		if bySN, err = s.repo.GetBySN(ctx, sn); err != nil {
			return nil, err
		}
	}

	if mac != "" {
		if byMAC, err = s.repo.GetByMAC(ctx, mac); err != nil {
			return nil, err
		}
	}

	if bySN != nil && byMAC != nil && bySN.ID != byMAC.ID {
		if bySN.OwnerUserID != userID || byMAC.OwnerUserID != userID {
			// The two identifiers point at rows owned by different accounts (or by
			// someone else): a historical split we must not resolve by picking a
			// winner. Someone has to decide, so refuse.
			return nil, werrors.NewConflictError(types.CardErrBoundToOther)
		}

		// Same account, two rows for one card: drop the later one so the card stops
		// being double-registered, then refresh what is left.
		keep, drop := bySN, byMAC
		if byMAC.BoundAt.Before(bySN.BoundAt) {
			keep, drop = byMAC, bySN
		}

		if err := s.repo.DeleteByID(ctx, drop.ID); err != nil {
			return nil, err
		}

		return s.refreshOwnBinding(ctx, keep, userID, sn, mac, name)
	}

	if bySN != nil {
		return s.refreshOwnBinding(ctx, bySN, userID, sn, mac, name)
	}

	if byMAC != nil {
		return s.refreshOwnBinding(ctx, byMAC, userID, sn, mac, name)
	}

	binding := &types.CardBinding{
		ID:            uuid.NewString(),
		MAC:           mac,
		DeviceName:    strings.TrimSpace(name),
		OwnerUserID:   userID,
		OwnerTenantID: tenantID,
		BoundAt:       time.Now().UTC(),
	}
	if sn != "" {
		binding.SN = &sn
	}

	if err := s.repo.Create(ctx, binding); err != nil {
		// A concurrent bind won the unique index. Re-read so the caller gets the
		// same 409 as a sequential second attempt instead of a 500.
		return s.reconcileAfterCreateConflict(ctx, userID, sn, mac)
	}

	return binding, nil
}

// refreshOwnBinding handles the "already mine" case: the card may come back with
// a new MAC (mainboard swap) or a serial we did not have before (older
// firmware), and neither must turn the card into someone else's.
func (s *cardBindingService) refreshOwnBinding(
	ctx context.Context, existing *types.CardBinding, userID, sn, mac, name string,
) (*types.CardBinding, error) {
	if existing.OwnerUserID != userID {
		return nil, werrors.NewConflictError(types.CardErrBoundToOther)
	}

	macChanged := mac != "" && existing.MAC != mac
	snMissing := existing.SN == nil && sn != ""
	nameChanged := strings.TrimSpace(name) != "" && existing.DeviceName != strings.TrimSpace(name)

	if !macChanged && !snMissing && !nameChanged {
		return existing, nil
	}

	if err := s.repo.Update(ctx, existing.ID, sn, mac, name); err != nil {
		// Most likely the new MAC already belongs to another card.
		return nil, werrors.NewConflictError(types.CardErrBoundToOther)
	}

	if sn != "" {
		existing.SN = &sn
	}
	if mac != "" {
		existing.MAC = mac
	}
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		existing.DeviceName = trimmed
	}

	return existing, nil
}

func (s *cardBindingService) reconcileAfterCreateConflict(
	ctx context.Context, userID, sn, mac string,
) (*types.CardBinding, error) {
	if sn != "" {
		if existing, err := s.repo.GetBySN(ctx, sn); err != nil {
			return nil, err
		} else if existing != nil {
			if existing.OwnerUserID != userID {
				return nil, werrors.NewConflictError(types.CardErrBoundToOther)
			}

			return existing, nil
		}
	}

	if mac != "" {
		if existing, err := s.repo.GetByMAC(ctx, mac); err != nil {
			return nil, err
		} else if existing != nil {
			if existing.OwnerUserID != userID {
				return nil, werrors.NewConflictError(types.CardErrBoundToOther)
			}

			return existing, nil
		}
	}

	return nil, werrors.NewInternalServerError("card binding could not be resolved")
}

func (s *cardBindingService) Unbind(ctx context.Context, userID, sn, mac string) error {
	sn = normalizeSN(sn)
	mac = normalizeMAC(mac)
	if sn == "" && mac == "" {
		return werrors.NewBadRequestError(types.CardErrMissingID)
	}

	var (
		existing *types.CardBinding
		err      error
	)

	if sn != "" {
		existing, err = s.repo.GetBySN(ctx, sn)
	} else {
		existing, err = s.repo.GetByMAC(ctx, mac)
	}
	if err != nil {
		return err
	}
	if existing == nil {
		return werrors.NewNotFoundError(types.CardErrNotBound)
	}
	if existing.OwnerUserID != userID {
		return werrors.NewForbiddenError(types.CardErrNotOwner)
	}

	return s.repo.DeleteByID(ctx, existing.ID)
}

func (s *cardBindingService) List(ctx context.Context, userID string) ([]*types.CardBinding, error) {
	return s.repo.ListByOwner(ctx, userID)
}

func (s *cardBindingService) VerifyOwnership(ctx context.Context, userID, sn, mac string) error {
	sn = normalizeSN(sn)

	var (
		existing *types.CardBinding
		err      error
	)

	if sn != "" {
		existing, err = s.repo.GetBySN(ctx, sn)
	} else {
		existing, err = s.repo.GetByMAC(ctx, normalizeMAC(mac))
	}
	if err != nil {
		return err
	}

	if existing == nil {
		return werrors.NewBadRequestError(types.CardErrNotBound)
	}
	if existing.OwnerUserID != userID {
		return werrors.NewConflictError(types.CardErrBoundToOther)
	}

	return nil
}
