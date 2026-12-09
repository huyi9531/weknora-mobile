-- A recording share is a *snapshot*, not a pointer. `recordings` rows are 24
-- hour drafts (RecordingDraftTTL) and the cleanup ticker deletes the row and the
-- audio; a link that joined back to the recording would die with it. Copying the
-- rendered Markdown here keeps the link alive for its own TTL and makes revoke,
-- edit and delete independent of the recording lifecycle.
--
-- The token is stored in clear text on purpose: it lives in the same row as the
-- snapshot body, so a database leak exposes the transcript anyway and hashing the
-- token would only cost the owner the ability to copy the link again from another
-- device. Tokens are 24 random bytes (base64url), single-purpose and revocable.
CREATE TABLE IF NOT EXISTS recording_shares (
    id VARCHAR(36) PRIMARY KEY,
    token VARCHAR(64) NOT NULL,
    tenant_id BIGINT NOT NULL,
    creator_id VARCHAR(128) NOT NULL,
    recording_id VARCHAR(36) NOT NULL DEFAULT '',
    title VARCHAR(255) NOT NULL DEFAULT '',
    body_md TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    access_count INTEGER NOT NULL DEFAULT 0,
    last_accessed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_recording_shares_token ON recording_shares(token);
CREATE INDEX IF NOT EXISTS idx_recording_shares_owner
    ON recording_shares(tenant_id, creator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recording_shares_recording
    ON recording_shares(recording_id);
CREATE INDEX IF NOT EXISTS idx_recording_shares_expires_at
    ON recording_shares(expires_at);
