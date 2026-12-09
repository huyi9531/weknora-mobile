package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"gorm.io/gorm"
)

type recordingShareRepository struct{ db *gorm.DB }

func NewRecordingShareRepository(db *gorm.DB) interfaces.RecordingShareRepository {
	return &recordingShareRepository{db: db}
}

func (r *recordingShareRepository) Create(ctx context.Context, share *types.RecordingShare) error {
	if share == nil {
		return fmt.Errorf("recording share is nil")
	}

	if err := r.db.WithContext(ctx).Create(share).Error; err != nil {
		return fmt.Errorf("create recording share: %w", err)
	}

	return nil
}

func (r *recordingShareRepository) GetByToken(ctx context.Context, token string) (*types.RecordingShare, error) {
	if strings.TrimSpace(token) == "" {
		return nil, nil
	}

	var share types.RecordingShare
	err := r.db.WithContext(ctx).Where("token = ?", token).First(&share).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get recording share by token: %w", err)
	}

	return &share, nil
}

func (r *recordingShareRepository) GetActiveByRecording(
	ctx context.Context, tenantID uint64, creatorID, recordingID string, now time.Time,
) (*types.RecordingShare, error) {
	if strings.TrimSpace(recordingID) == "" {
		return nil, nil
	}

	var share types.RecordingShare
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND creator_id = ? AND recording_id = ?", tenantID, creatorID, recordingID).
		Where("revoked_at IS NULL AND expires_at > ?", now).
		Order("created_at DESC").
		First(&share).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get active recording share: %w", err)
	}

	return &share, nil
}

// Revoke is scoped by owner: an id belonging to someone else affects no rows and
// returns false, which the service turns into the same 404 an unknown id gets.
func (r *recordingShareRepository) Revoke(
	ctx context.Context, tenantID uint64, creatorID, id string, now time.Time,
) (bool, error) {
	if strings.TrimSpace(id) == "" {
		return false, nil
	}

	result := r.db.WithContext(ctx).
		Model(&types.RecordingShare{}).
		Where("id = ? AND tenant_id = ? AND creator_id = ? AND revoked_at IS NULL", id, tenantID, creatorID).
		Update("revoked_at", now)
	if result.Error != nil {
		return false, fmt.Errorf("revoke recording share: %w", result.Error)
	}

	return result.RowsAffected > 0, nil
}

func (r *recordingShareRepository) Touch(ctx context.Context, id string, now time.Time) error {
	if strings.TrimSpace(id) == "" {
		return nil
	}

	if err := r.db.WithContext(ctx).
		Model(&types.RecordingShare{}).
		Where("id = ?", id).
		Updates(map[string]any{
			"access_count":     gorm.Expr("access_count + 1"),
			"last_accessed_at": now,
		}).Error; err != nil {
		return fmt.Errorf("touch recording share: %w", err)
	}

	return nil
}
