package repository

import (
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// Runs the real SQLite migration files instead of AutoMigrate so a syntax or
// constraint mistake fails here and not on a deployed instance.
func TestCardBindingsMigration(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:card-migration?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)

	for _, path := range []string{
		"../../../migrations/sqlite/000053_recordings.up.sql",
		"../../../migrations/sqlite/000054_card_bindings.up.sql",
		"../../../migrations/sqlite/000055_recordings_card_sn.up.sql",
	} {
		sql, readErr := os.ReadFile(path)
		require.NoError(t, readErr, path)
		require.NoError(t, db.Exec(string(sql)).Error, path)
	}

	assert.True(t, db.Migrator().HasTable("card_bindings"))
	assert.True(t, db.Migrator().HasColumn("recordings", "card_sn"))

	insert := `INSERT INTO card_bindings
        (id, sn, mac, device_name, owner_user_id, owner_tenant_id, bound_at, created_at, updated_at)
        VALUES (?, ?, ?, '', ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
	require.NoError(t, db.Exec(insert, "b1", "SN-1", "MAC-1", "user-1").Error)

	// The MAC is the admission key, so it must be unique.
	assert.Error(t, db.Exec(insert, "b2", "SN-2", "MAC-1", "user-2").Error)
	// The serial must be unique too.
	assert.Error(t, db.Exec(insert, "b3", "SN-1", "MAC-3", "user-2").Error)

	// Firmware that never answers getSn() leaves several rows with a NULL serial.
	nullSN := `INSERT INTO card_bindings
        (id, sn, mac, device_name, owner_user_id, owner_tenant_id, bound_at, created_at, updated_at)
        VALUES (?, NULL, ?, '', ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
	require.NoError(t, db.Exec(nullSN, "b4", "MAC-4", "user-1").Error)
	require.NoError(t, db.Exec(nullSN, "b5", "MAC-5", "user-1").Error)
}

// The same physical card used to be able to sit in two rows when the firmware
// reported the MAC in a different shape (or a serial one time and nothing the
// next). The identity migration collapses those rows on the canonical MAC and
// leaves the earliest owner in place.
func TestCardBindingsIdentityMigrationCollapsesDuplicateRows(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:card-identity?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)

	base, err := os.ReadFile("../../../migrations/sqlite/000054_card_bindings.up.sql")
	require.NoError(t, err)
	require.NoError(t, db.Exec(string(base)).Error)

	insert := `INSERT INTO card_bindings
        (id, sn, mac, device_name, owner_user_id, owner_tenant_id, bound_at, created_at, updated_at)
        VALUES (?, ?, ?, 'CB08', ?, ?, ?, ?, ?)`

	older := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	newer := older.Add(24 * time.Hour)

	require.NoError(t, db.Exec(insert, "row-a", "SN-1", "D1:A1:D6:00:00:01", "user-1", 1, older, older, older).Error)
	require.NoError(t, db.Exec(insert, "row-b", nil, "d1a1d6000001", "user-2", 2, newer, newer, newer).Error)
	require.NoError(t, db.Exec(insert, "row-c", nil, "D1-A1-D6-00-00-02", "user-2", 2, newer, newer, newer).Error)

	migration, err := os.ReadFile("../../../migrations/sqlite/000056_card_bindings_identity.up.sql")
	require.NoError(t, err)
	require.NoError(t, db.Exec(string(migration)).Error)

	type row struct {
		ID          string
		MAC         string
		OwnerUserID string
	}

	var rows []row
	require.NoError(t, db.Raw("SELECT id, mac, owner_user_id FROM card_bindings ORDER BY id").Scan(&rows).Error)

	require.Len(t, rows, 2)
	assert.Equal(t, "row-a", rows[0].ID, "最早绑定的一行保留")
	assert.Equal(t, "D1A1D6000001", rows[0].MAC)
	assert.Equal(t, "user-1", rows[0].OwnerUserID)
	assert.Equal(t, "D1A1D6000002", rows[1].MAC, "不相干的行只做规范化")
}
