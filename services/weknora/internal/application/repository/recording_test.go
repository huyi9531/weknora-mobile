package repository

import (
	"context"
	"testing"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func setupRecordingTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&types.Recording{}, &types.RecordingExport{}))
	return db
}

func newTestRecording(id string) *types.Recording {
	now := time.Now().UTC().Truncate(time.Microsecond)
	return &types.Recording{
		ID: id, TenantID: 7, CreatorID: "user-1", Title: "客户拜访",
		Status: types.RecordingStatusTranscribing, Source: "card",
		DurationSeconds: 120, FileName: "note.ogg", MimeType: "audio/ogg",
		FileSize: 1024, ResourceRef: "local://note.ogg",
		TranscriptSegments: types.JSON(`[]`),
		ExpiresAt:          now.Add(24 * time.Hour), CreatedAt: now, UpdatedAt: now,
	}
}

func TestRecordingRepositoryCreateIsIdempotentAndOwnerScoped(t *testing.T) {
	db := setupRecordingTestDB(t)
	repo := NewRecordingRepository(db)
	ctx := context.Background()

	first, inserted, err := repo.CreateIfAbsent(ctx, newTestRecording("rec-1"))
	require.NoError(t, err)
	require.True(t, inserted)
	require.Equal(t, "rec-1", first.ID)

	duplicate := newTestRecording("rec-1")
	duplicate.Title = "另一份"
	got, inserted, err := repo.CreateIfAbsent(ctx, duplicate)
	require.NoError(t, err)
	require.False(t, inserted)
	require.Equal(t, "客户拜访", got.Title, "a retry must return the stored row, not overwrite it")

	missing, err := repo.GetOwned(ctx, 8, "user-1", "rec-1")
	require.NoError(t, err)
	require.Nil(t, missing, "another tenant must not see the recording")

	otherUser, err := repo.GetOwned(ctx, 7, "user-2", "rec-1")
	require.NoError(t, err)
	require.Nil(t, otherUser, "another user must not see the recording")
}

func TestRecordingRepositoryListCursorAndStatusCAS(t *testing.T) {
	db := setupRecordingTestDB(t)
	repo := NewRecordingRepository(db)
	ctx := context.Background()

	for i := 0; i < 3; i++ {
		row := newTestRecording("rec-" + string(rune('a'+i)))
		row.CreatedAt = time.Now().UTC().Add(time.Duration(i) * time.Second)
		_, _, err := repo.CreateIfAbsent(ctx, row)
		require.NoError(t, err)
	}

	rows, next, err := repo.ListOwned(ctx, 7, "user-1", "", 2)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	require.NotEmpty(t, next)
	require.Equal(t, "rec-c", rows[0].ID)

	nextRows, _, err := repo.ListOwned(ctx, 7, "user-1", next, 2)
	require.NoError(t, err)
	require.Len(t, nextRows, 1)
	require.Equal(t, "rec-a", nextRows[0].ID)

	switched, err := repo.UpdateStatusCAS(ctx, 7, "rec-a",
		types.RecordingStatusTranscribing, types.RecordingStatusSummarizing)
	require.NoError(t, err)
	require.True(t, switched)

	again, err := repo.UpdateStatusCAS(ctx, 7, "rec-a",
		types.RecordingStatusTranscribing, types.RecordingStatusSummarizing)
	require.NoError(t, err)
	require.False(t, again, "a repeated task must not transition a row twice")
}

func TestRecordingRepositoryUpdatesGeneratedTitleOnlyWhenExpected(t *testing.T) {
	db := setupRecordingTestDB(t)
	repo := NewRecordingRepository(db)
	ctx := context.Background()
	row := newTestRecording("rec-title")
	row.Title = "录音 2026-11-20 21:55"
	_, _, err := repo.CreateIfAbsent(ctx, row)
	require.NoError(t, err)

	require.NoError(t, repo.UpdateGeneratedTitle(ctx, 7, "rec-title", "用户已修改", "客户拜访"))
	unchanged, err := repo.GetOwned(ctx, 7, "user-1", "rec-title")
	require.NoError(t, err)
	require.Equal(t, "录音 2026-11-20 21:55", unchanged.Title)

	require.NoError(t, repo.UpdateGeneratedTitle(ctx, 7, "rec-title", "录音 2026-11-20 21:55", "客户拜访"))
	updated, err := repo.GetOwned(ctx, 7, "user-1", "rec-title")
	require.NoError(t, err)
	require.Equal(t, "客户拜访", updated.Title)
}

func TestRecordingExportIsUniquePerRecordingAndKB(t *testing.T) {
	db := setupRecordingTestDB(t)
	repo := NewRecordingRepository(db)
	ctx := context.Background()

	export := &types.RecordingExport{
		TenantID: 7, RecordingID: "rec-1", KnowledgeBaseID: "kb-1",
		KnowledgeID: "k-1", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	require.NoError(t, repo.CreateExport(ctx, export))

	got, err := repo.GetExport(ctx, 7, "rec-1", "kb-1")
	require.NoError(t, err)
	require.Equal(t, "k-1", got.KnowledgeID)

	duplicate := &types.RecordingExport{
		TenantID: 7, RecordingID: "rec-1", KnowledgeBaseID: "kb-1",
		KnowledgeID: "k-2", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	require.Error(t, repo.CreateExport(ctx, duplicate), "the unique key must prevent duplicate exports")
}
