package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"gorm.io/gorm"
)

type cardBindingRepository struct{ db *gorm.DB }

func NewCardBindingRepository(db *gorm.DB) interfaces.CardBindingRepository {
	return &cardBindingRepository{db: db}
}

func (r *cardBindingRepository) GetBySN(ctx context.Context, sn string) (*types.CardBinding, error) {
	if strings.TrimSpace(sn) == "" {
		return nil, nil
	}

	var binding types.CardBinding
	err := r.db.WithContext(ctx).Where("sn = ?", sn).First(&binding).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get card binding by sn: %w", err)
	}

	return &binding, nil
}

func (r *cardBindingRepository) GetByMAC(ctx context.Context, mac string) (*types.CardBinding, error) {
	if strings.TrimSpace(mac) == "" {
		return nil, nil
	}

	var binding types.CardBinding
	err := r.db.WithContext(ctx).Where("mac = ?", mac).First(&binding).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get card binding by mac: %w", err)
	}

	return &binding, nil
}

func (r *cardBindingRepository) ListByOwner(ctx context.Context, userID string) ([]*types.CardBinding, error) {
	var rows []*types.CardBinding
	if err := r.db.WithContext(ctx).
		Where("owner_user_id = ?", userID).
		Order("bound_at DESC").
		Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("list card bindings: %w", err)
	}

	return rows, nil
}

func (r *cardBindingRepository) Create(ctx context.Context, binding *types.CardBinding) error {
	if binding == nil {
		return fmt.Errorf("card binding is nil")
	}
	if err := r.db.WithContext(ctx).Create(binding).Error; err != nil {
		return fmt.Errorf("create card binding: %w", err)
	}

	return nil
}

func (r *cardBindingRepository) Update(ctx context.Context, id, sn, mac, name string) error {
	updates := map[string]any{"mac": mac}
	if strings.TrimSpace(sn) != "" {
		updates["sn"] = sn
	}
	if strings.TrimSpace(name) != "" {
		updates["device_name"] = name
	}

	if err := r.db.WithContext(ctx).
		Model(&types.CardBinding{}).
		Where("id = ?", id).
		Updates(updates).Error; err != nil {
		return fmt.Errorf("update card binding: %w", err)
	}

	return nil
}

func (r *cardBindingRepository) DeleteByID(ctx context.Context, id string) error {
	if err := r.db.WithContext(ctx).Where("id = ?", id).Delete(&types.CardBinding{}).Error; err != nil {
		return fmt.Errorf("delete card binding: %w", err)
	}

	return nil
}
