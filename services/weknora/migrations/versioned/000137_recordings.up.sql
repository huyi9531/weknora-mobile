-- First-class recording documents: audio, transcript, one-screen summary and
-- idempotent knowledge-base exports. These rows are owned by a single user and
-- are intentionally not session-scoped.
CREATE TABLE IF NOT EXISTS recordings (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    creator_id VARCHAR(128) NOT NULL,
    title VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'card',
    device_id VARCHAR(128) NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    file_name VARCHAR(1024) NOT NULL DEFAULT '',
    mime_type VARCHAR(255) NOT NULL DEFAULT '',
    file_size BIGINT NOT NULL DEFAULT 0,
    resource_ref TEXT NOT NULL DEFAULT '',
    transcript_text TEXT,
    transcript_segments JSONB NOT NULL DEFAULT '[]',
    transcript_provider VARCHAR(128) NOT NULL DEFAULT '',
    summary_json JSONB,
    summary_raw TEXT,
    summary_model VARCHAR(128) NOT NULL DEFAULT '',
    summary_generated_at TIMESTAMPTZ,
    error_stage VARCHAR(20) NOT NULL DEFAULT '',
    error_code VARCHAR(64) NOT NULL DEFAULT '',
    error_message TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_recordings_owner
    ON recordings(tenant_id, creator_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recordings_status
    ON recordings(status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recordings_expires_at
    ON recordings(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recordings_deleted_at ON recordings(deleted_at);

CREATE TABLE IF NOT EXISTS recording_exports (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    recording_id VARCHAR(36) NOT NULL,
    knowledge_base_id VARCHAR(36) NOT NULL,
    knowledge_id VARCHAR(36) NOT NULL DEFAULT '',
    audio_knowledge_id VARCHAR(36) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_recording_export
    ON recording_exports(recording_id, knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_recording_exports_owner
    ON recording_exports(tenant_id, recording_id);
