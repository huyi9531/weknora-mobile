-- One recording card belongs to exactly one account. The phone remembers the
-- card locally for offline use, but this row is the authority: it survives a
-- reinstall, follows the account across devices, and is what the pre-connection
-- admission check and the upload check both read.
--
-- sn is nullable because some firmware never answers `getSn()`; ownership is
-- keyed on sn when present and falls back to the BLE MAC otherwise.
CREATE TABLE IF NOT EXISTS card_bindings (
    id VARCHAR(36) PRIMARY KEY,
    sn VARCHAR(64),
    mac VARCHAR(32) NOT NULL,
    device_name VARCHAR(128) NOT NULL DEFAULT '',
    owner_user_id VARCHAR(128) NOT NULL,
    owner_tenant_id BIGINT NOT NULL,
    bound_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_card_bindings_sn ON card_bindings(sn);
CREATE UNIQUE INDEX IF NOT EXISTS uq_card_bindings_mac ON card_bindings(mac);
CREATE INDEX IF NOT EXISTS idx_card_bindings_owner ON card_bindings(owner_user_id);
