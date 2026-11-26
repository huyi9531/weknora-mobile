package repository

import (
	"os"
	"testing"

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
