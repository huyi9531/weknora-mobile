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
func normalizeMAC(mac string) string {
	return strings.ToUpper(strings.TrimSpace(mac))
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
	sn = strings.TrimSpace(sn)
	mac = normalizeMAC(mac)

	if sn == "" && mac == "" {
		return nil, werrors.NewBadRequestError(types.CardErrMissingID)
	}

	// The serial is the stable identity: prefer it, then fall back to the MAC
	// for firmware that never answers getSn().
	if sn != "" {
		existing, err := s.repo.GetBySN(ctx, sn)
		if err != nil {
			return nil, err
		}

		if existing != nil {
			return s.refreshOwnBinding(ctx, existing, userID, sn, mac, name)
		}
	}

	if mac != "" {
		existing, err := s.repo.GetByMAC(ctx, mac)
		if err != nil {
			return nil, err
		}

		if existing != nil {
			return s.refreshOwnBinding(ctx, existing, userID, sn, mac, name)
		}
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
	sn = strings.TrimSpace(sn)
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
	sn = strings.TrimSpace(sn)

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
