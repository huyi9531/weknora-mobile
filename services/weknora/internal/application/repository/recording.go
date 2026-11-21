package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type recordingRepository struct{ db *gorm.DB }

func NewRecordingRepository(db *gorm.DB) interfaces.RecordingRepository {
	return &recordingRepository{db: db}
}

func (r *recordingRepository) CreateIfAbsent(
	ctx context.Context, recording *types.Recording,
) (*types.Recording, bool, error) {
	if recording == nil {
		return nil, false, fmt.Errorf("recording is nil")
	}
	if recording.ID == "" {
		recording.ID = uuid.NewString()
	}
	result := r.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(recording)
	if result.Error == nil && result.RowsAffected > 0 {
		return recording, true, nil
	}
	existing, err := r.GetOwned(ctx, recording.TenantID, recording.CreatorID, recording.ID)
	if err != nil {
		return nil, false, err
	}
	if existing == nil {
		return nil, false, fmt.Errorf("recording insert conflicted but row is missing")
	}
	return existing, false, nil
}

func (r *recordingRepository) GetOwned(
	ctx context.Context, tenantID uint64, creatorID, id string,
) (*types.Recording, error) {
	var recording types.Recording
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND creator_id = ? AND id = ?", tenantID, creatorID, id).
		First(&recording).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &recording, nil
}

func (r *recordingRepository) ListOwned(
	ctx context.Context, tenantID uint64, creatorID, cursor string, limit int,
) ([]*types.Recording, string, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND creator_id = ?", tenantID, creatorID)
	if cursor != "" {
		at, id, ok := parseRecordingCursor(cursor)
		if !ok {
			return nil, "", fmt.Errorf("invalid cursor")
		}
		query = query.Where("(created_at < ? OR (created_at = ? AND id < ?))", at, at, id)
	}
	var rows []*types.Recording
	if err := query.Order("created_at DESC, id DESC").Limit(limit + 1).Find(&rows).Error; err != nil {
		return nil, "", err
	}
	next := ""
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		next = last.CreatedAt.UTC().Format(time.RFC3339Nano) + "|" + last.ID
	}
	return rows, next, nil
}

func parseRecordingCursor(cursor string) (time.Time, string, bool) {
	atRaw, id, ok := strings.Cut(cursor, "|")
	if !ok || strings.TrimSpace(id) == "" {
		return time.Time{}, "", false
	}
	at, err := time.Parse(time.RFC3339Nano, atRaw)
	if err != nil {
		return time.Time{}, "", false
	}
	return at, id, true
}

func (r *recordingRepository) UpdateStatusCAS(
	ctx context.Context, tenantID uint64, id, from, to string,
) (bool, error) {
	result := r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND id = ? AND status = ?", tenantID, id, from).
		Updates(map[string]interface{}{
			"status": to, "error_stage": "", "error_code": "", "error_message": "",
		})
	return result.RowsAffected > 0, result.Error
}

func (r *recordingRepository) UpdateTranscript(
	ctx context.Context, tenantID uint64, id, text, provider string, segments types.JSON,
) error {
	if len(segments) == 0 {
		segments = types.JSON(`[]`)
	}
	return r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND id = ?", tenantID, id).
		Updates(map[string]interface{}{
			"transcript_text": text, "transcript_provider": provider,
			"transcript_segments": segments,
		}).Error
}

func (r *recordingRepository) UpdateSummary(
	ctx context.Context, tenantID uint64, id string,
	summary types.JSON, raw, model string, generatedAt time.Time,
) error {
	return r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND id = ?", tenantID, id).
		Updates(map[string]interface{}{
			"summary_json": summary, "summary_raw": raw, "summary_model": model,
			"summary_generated_at": generatedAt,
			"status":               types.RecordingStatusReady,
			"error_stage":          "", "error_code": "", "error_message": "",
		}).Error
}

func (r *recordingRepository) UpdateGeneratedTitle(
	ctx context.Context, tenantID uint64, id, expectedTitle, title string,
) error {
	return r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND id = ? AND title = ?", tenantID, id, expectedTitle).
		Update("title", title).Error
}

func (r *recordingRepository) UpdateTitleAndSummary(
	ctx context.Context, tenantID uint64, creatorID, id, title string, summary types.JSON,
) (*types.Recording, error) {
	recording, err := r.GetOwned(ctx, tenantID, creatorID, id)
	if err != nil || recording == nil {
		return recording, err
	}
	updates := map[string]interface{}{"title": title}
	if len(summary) > 0 {
		updates["summary_json"] = summary
	}
	if err := r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND creator_id = ? AND id = ?", tenantID, creatorID, id).
		Updates(updates).Error; err != nil {
		return nil, err
	}
	return r.GetOwned(ctx, tenantID, creatorID, id)
}

func (r *recordingRepository) MarkFailed(
	ctx context.Context, tenantID uint64, id, stage, code, message string,
) error {
	return r.db.WithContext(ctx).Model(&types.Recording{}).
		Where("tenant_id = ? AND id = ?", tenantID, id).
		Updates(map[string]interface{}{
			"status": types.RecordingStatusFailed, "error_stage": stage,
			"error_code": code, "error_message": message,
		}).Error
}

func (r *recordingRepository) Delete(ctx context.Context, tenantID uint64, creatorID, id string) error {
	return r.db.WithContext(ctx).
		Where("tenant_id = ? AND creator_id = ? AND id = ?", tenantID, creatorID, id).
		Delete(&types.Recording{}).Error
}

func (r *recordingRepository) ListExpired(
	ctx context.Context, before time.Time, limit int,
) ([]*types.Recording, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var rows []*types.Recording
	err := r.db.WithContext(ctx).
		Where("expires_at <= ? AND status IN ?", before, []string{
			types.RecordingStatusReady, types.RecordingStatusFailed,
		}).
		Order("expires_at ASC").Limit(limit).Find(&rows).Error
	return rows, err
}

func (r *recordingRepository) GetExport(
	ctx context.Context, tenantID uint64, recordingID, kbID string,
) (*types.RecordingExport, error) {
	var export types.RecordingExport
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND recording_id = ? AND knowledge_base_id = ?", tenantID, recordingID, kbID).
		First(&export).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &export, err
}

func (r *recordingRepository) CreateExport(ctx context.Context, export *types.RecordingExport) error {
	if export == nil {
		return fmt.Errorf("recording export is nil")
	}
	if export.ID == "" {
		export.ID = uuid.NewString()
	}
	return r.db.WithContext(ctx).Create(export).Error
}

func (r *recordingRepository) UpdateExport(ctx context.Context, export *types.RecordingExport) error {
	return r.db.WithContext(ctx).Model(&types.RecordingExport{}).
		Where("tenant_id = ? AND id = ?", export.TenantID, export.ID).
		Updates(map[string]interface{}{
			"knowledge_id":       export.KnowledgeID,
			"audio_knowledge_id": export.AudioKnowledgeID,
		}).Error
}

func (r *recordingRepository) ListExports(
	ctx context.Context, tenantID uint64, recordingID string,
) ([]*types.RecordingExport, error) {
	var rows []*types.RecordingExport
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND recording_id = ?", tenantID, recordingID).
		Order("created_at ASC").Find(&rows).Error
	return rows, err
}
