package repository

import (
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// Runs the real SQLite migration file instead of AutoMigrate so a syntax or
// constraint mistake fails here and not on a deployed instance.
func TestRecordingSharesMigration(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:recording-shares-migration?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)

	sql, err := os.ReadFile("../../../migrations/sqlite/000057_recording_shares.up.sql")
	require.NoError(t, err)
	require.NoError(t, db.Exec(string(sql)).Error)

	require.True(t, db.Migrator().HasTable("recording_shares"))

	insert := `INSERT INTO recording_shares
        (id, token, tenant_id, creator_id, recording_id, title, body_md, expires_at, created_at, updated_at)
        VALUES (?, ?, 1, 'user-1', ?, '纪要', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
	require.NoError(t, db.Exec(insert, "id-1", "tok-1", "rec-1", "# 一").Error)

	// The token is the only credential a reader has, so it has to be unique.
	assert.Error(t, db.Exec(insert, "id-2", "tok-1", "rec-2", "# 二").Error,
		"duplicate token must be rejected")

	// Defaults must exist so the repository never has to write NULL-safe values.
	var row struct {
		AccessCount int
		RevokedAt   *string
	}
	require.NoError(t, db.Raw(
		`SELECT access_count, revoked_at FROM recording_shares WHERE id = 'id-1'`,
	).Scan(&row).Error)
	assert.Equal(t, 0, row.AccessCount)
	assert.Nil(t, row.RevokedAt)
}
