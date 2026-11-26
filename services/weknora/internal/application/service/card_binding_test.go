package service

import (
	"context"
	"net/http"
	"testing"

	"github.com/Tencent/WeKnora/internal/application/repository"
	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

const (
	testOwner  = "user-1"
	testOther  = "user-2"
	testCardSN = "SN-0001"
	testCardMA = "D1:A1:D6:00:00:01"
)

func newCardBindingServiceForTest(t *testing.T) interfaces.CardBindingService {
	t.Helper()

	db, err := gorm.Open(sqlite.Open("file:card-binding-test?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&types.CardBinding{}))

	t.Cleanup(func() {
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})

	return NewCardBindingService(repository.NewCardBindingRepository(db))
}

func appErrCode(t *testing.T, err error) (string, int) {
	t.Helper()

	var appErr *werrors.AppError
	require.ErrorAs(t, err, &appErr)

	return appErr.Message, appErr.HTTPCode
}

func TestCardBindingLookupUnbound(t *testing.T) {
	svc := newCardBindingServiceForTest(t)

	state, err := svc.Lookup(context.Background(), testOwner, testCardMA)

	require.NoError(t, err)
	assert.Equal(t, types.CardStateUnbound, state)
}

func TestCardBindingBindThenLookupMine(t *testing.T) {
	svc := newCardBindingServiceForTest(t)

	binding, err := svc.Bind(context.Background(), testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)
	require.NotEmpty(t, binding.ID)
	require.NotNil(t, binding.SN)
	assert.Equal(t, testCardSN, *binding.SN)

	state, err := svc.Lookup(context.Background(), testOwner, testCardMA)
	require.NoError(t, err)
	assert.Equal(t, types.CardStateMine, state)
}

func TestCardBindingRejectsAnotherAccount(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)

	_, err = svc.Bind(ctx, testOther, 2, testCardSN, testCardMA, "CB08")
	require.Error(t, err)
	code, status := appErrCode(t, err)
	assert.Equal(t, types.CardErrBoundToOther, code)
	assert.Equal(t, http.StatusConflict, status)

	state, err := svc.Lookup(ctx, testOther, testCardMA)
	require.NoError(t, err)
	assert.Equal(t, types.CardStateOther, state)
}

func TestCardBindingIsIdempotentForOwner(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	first, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)

	second, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)
	assert.Equal(t, first.ID, second.ID)
}

func TestCardBindingFollowsMainboardSwap(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)

	// Same serial, new MAC: the card must not become someone else's just
	// because the radio address changed.
	updated, err := svc.Bind(ctx, testOwner, 1, testCardSN, "D1:A1:D6:00:00:09", "CB08")
	require.NoError(t, err)
	assert.Equal(t, "D1:A1:D6:00:00:09", updated.MAC)

	state, err := svc.Lookup(ctx, testOwner, "D1:A1:D6:00:00:09")
	require.NoError(t, err)
	assert.Equal(t, types.CardStateMine, state)
}

func TestCardBindingFallsBackToMACWhenFirmwareHasNoSN(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	binding, err := svc.Bind(ctx, testOwner, 1, "", testCardMA, "CB08")
	require.NoError(t, err)
	assert.Nil(t, binding.SN)

	require.NoError(t, svc.VerifyOwnership(ctx, testOwner, "", testCardMA))

	state, err := svc.Lookup(ctx, testOwner, testCardMA)
	require.NoError(t, err)
	assert.Equal(t, types.CardStateMine, state)
}

func TestCardBindingBackfillsSerialOnNextBind(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, "", testCardMA, "CB08")
	require.NoError(t, err)

	backfilled, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)
	require.NotNil(t, backfilled.SN)
	assert.Equal(t, testCardSN, *backfilled.SN)
}

func TestCardBindingUnbindOnlyByOwner(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)

	err = svc.Unbind(ctx, testOther, testCardSN, "")
	require.Error(t, err)
	code, status := appErrCode(t, err)
	assert.Equal(t, types.CardErrNotOwner, code)
	assert.Equal(t, http.StatusForbidden, status)

	require.NoError(t, svc.Unbind(ctx, testOwner, testCardSN, ""))

	state, err := svc.Lookup(ctx, testOwner, testCardMA)
	require.NoError(t, err)
	assert.Equal(t, types.CardStateUnbound, state)

	// Released: the other account may now bind it.
	_, err = svc.Bind(ctx, testOther, 2, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)
}

func TestCardBindingUnbindsByMACWhenFirmwareHasNoSN(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, "", testCardMA, "CB08")
	require.NoError(t, err)

	require.NoError(t, svc.Unbind(ctx, testOwner, "", testCardMA))

	state, err := svc.Lookup(ctx, testOwner, testCardMA)
	require.NoError(t, err)
	assert.Equal(t, types.CardStateUnbound, state)
}

func TestCardVerifyOwnershipRejectsStrangersAndUnregistered(t *testing.T) {
	svc := newCardBindingServiceForTest(t)
	ctx := context.Background()

	_, err := svc.Bind(ctx, testOwner, 1, testCardSN, testCardMA, "CB08")
	require.NoError(t, err)

	require.NoError(t, svc.VerifyOwnership(ctx, testOwner, testCardSN, ""))

	err = svc.VerifyOwnership(ctx, testOther, testCardSN, "")
	require.Error(t, err)
	code, status := appErrCode(t, err)
	assert.Equal(t, types.CardErrBoundToOther, code)
	assert.Equal(t, http.StatusConflict, status)

	err = svc.VerifyOwnership(ctx, testOwner, "SN-UNKNOWN", "")
	require.Error(t, err)
	code, _ = appErrCode(t, err)
	assert.Equal(t, types.CardErrNotBound, code)
}
