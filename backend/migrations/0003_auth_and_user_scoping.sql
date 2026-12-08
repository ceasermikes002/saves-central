-- Auth tables matching rs-auth-postgres 0.1.2 schema (applied in our single
-- SQLx migration ledger to avoid version-number collisions on _sqlx_migrations).

CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    name TEXT,
    password_hash TEXT,
    email_verified_at TIMESTAMPTZ,
    image TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS sessions (
    id BIGSERIAL PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS verifications (
    id BIGSERIAL PRIMARY KEY,
    identifier TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verifications_identifier ON verifications(identifier);
CREATE UNIQUE INDEX IF NOT EXISTS idx_verifications_token_hash ON verifications(token_hash);

CREATE TABLE IF NOT EXISTS accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    access_token TEXT,
    refresh_token TEXT,
    access_token_expires_at TIMESTAMPTZ,
    scope TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(provider_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
    id BIGSERIAL PRIMARY KEY,
    provider_id TEXT NOT NULL,
    csrf_state TEXT NOT NULL,
    pkce_verifier TEXT NOT NULL,
    intent TEXT NOT NULL DEFAULT 'login',
    link_user_id BIGINT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_states_csrf_state ON oauth_states (csrf_state);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires_at ON oauth_states (expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_states_link_user_id
    ON oauth_states (link_user_id)
    WHERE link_user_id IS NOT NULL;

-- Clean slate for previously unowned single-tenant rows so user_id is NOT NULL from day one.
TRUNCATE TABLE saved_item_collections, saved_items, collections, import_batches;

ALTER TABLE saved_items
    ADD COLUMN user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE saved_items
    DROP CONSTRAINT saved_items_platform_identity_key_key,
    ADD CONSTRAINT saved_items_user_platform_identity_key_key
        UNIQUE (user_id, platform, identity_key);

DROP INDEX IF EXISTS idx_saved_items_platform_saved_at_id;
CREATE INDEX idx_saved_items_user_platform_saved_at_id
    ON saved_items (user_id, platform, saved_at DESC NULLS LAST, id ASC);

ALTER TABLE collections
    ADD COLUMN user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE collections
    DROP CONSTRAINT collections_platform_name_key,
    ADD CONSTRAINT collections_user_platform_name_key
        UNIQUE (user_id, platform, name);

CREATE INDEX idx_collections_user_platform
    ON collections (user_id, platform);

ALTER TABLE import_batches
    ADD COLUMN user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX idx_import_batches_user_id
    ON import_batches (user_id);
