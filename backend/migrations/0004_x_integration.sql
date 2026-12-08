-- Multi-platform support and X (Twitter) OAuth + periodic bookmark sync state.

ALTER TABLE saved_items
    DROP CONSTRAINT IF EXISTS saved_items_platform_check,
    ADD CONSTRAINT saved_items_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok'));

ALTER TABLE collections
    DROP CONSTRAINT IF EXISTS collections_platform_check,
    ADD CONSTRAINT collections_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok'));

ALTER TABLE import_batches
    DROP CONSTRAINT IF EXISTS import_batches_platform_check,
    ADD CONSTRAINT import_batches_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok'));

ALTER TABLE import_batches
    ADD COLUMN IF NOT EXISTS trigger_source TEXT NOT NULL DEFAULT 'upload'
        CHECK (trigger_source IN ('upload', 'initial', 'manual', 'scheduled'));

-- Dedicated integration connections table (separate from rs-auth login accounts) so OAuth
-- sync credentials, cadence clocks, and error state stay isolated from user authentication.
CREATE TABLE platform_connections (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('x')),
    external_user_id TEXT NOT NULL,
    external_username TEXT,
    external_display_name TEXT,
    access_token_encrypted TEXT NOT NULL,
    refresh_token_encrypted TEXT,
    token_expires_at TIMESTAMPTZ,
    scope TEXT,
    status TEXT NOT NULL DEFAULT 'connected'
        CHECK (status IN ('connected', 'reauth_required', 'error')),
    last_synced_at TIMESTAMPTZ,
    last_manual_sync_at TIMESTAMPTZ,
    next_scheduled_sync_at TIMESTAMPTZ,
    sync_in_progress BOOLEAN NOT NULL DEFAULT FALSE,
    last_sync_error TEXT,
    last_batch_id UUID REFERENCES import_batches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, platform)
);

CREATE INDEX idx_platform_connections_due_sync
    ON platform_connections (platform, status, next_scheduled_sync_at)
    WHERE sync_in_progress = FALSE;

-- Short-lived PKCE state rows for third-party platform integration OAuth handshakes.
CREATE TABLE platform_oauth_states (
    state TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('x')),
    pkce_verifier TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_platform_oauth_states_expires_at
    ON platform_oauth_states (expires_at);
