-- Multi-social-media account support (Main & Alt per platform).
--
-- Introduces `platform_accounts` so each user can maintain up to two strictly isolated
-- accounts (`main` and `alt`) per platform across Instagram, X, TikTok, YouTube, and
-- Pinterest. All pre-existing user data is deterministically backfilled into each
-- platform's `main` account with zero data loss.

CREATE TABLE platform_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube', 'pinterest')),
    slot TEXT NOT NULL CHECK (slot IN ('main', 'alt')),
    label TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, platform, slot)
);

CREATE INDEX idx_platform_accounts_user_platform
    ON platform_accounts (user_id, platform, slot);

-- Backfill a `main` account for every (user_id, platform) that already has persisted data.
INSERT INTO platform_accounts (user_id, platform, slot, label)
SELECT DISTINCT user_id, platform, 'main', 'Main'
FROM (
    SELECT user_id, platform FROM saved_items
    UNION
    SELECT user_id, platform FROM collections
    UNION
    SELECT user_id, platform FROM import_batches
    UNION
    SELECT user_id, platform FROM platform_connections
    UNION
    SELECT user_id, 'youtube' AS platform FROM youtube_synced_playlists
) AS existing_accounts
ON CONFLICT (user_id, platform, slot) DO NOTHING;

-- 1. saved_items: isolate saves per platform account.
ALTER TABLE saved_items
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

UPDATE saved_items si
SET platform_account_id = pa.id
FROM platform_accounts pa
WHERE pa.user_id = si.user_id
  AND pa.platform = si.platform
  AND pa.slot = 'main'
  AND si.platform_account_id IS NULL;

ALTER TABLE saved_items
    ALTER COLUMN platform_account_id SET NOT NULL;

ALTER TABLE saved_items
    DROP CONSTRAINT saved_items_user_platform_identity_key_key,
    ADD CONSTRAINT saved_items_user_account_identity_key_key
        UNIQUE (user_id, platform_account_id, identity_key);

CREATE INDEX idx_saved_items_user_account_saved_at_id
    ON saved_items (user_id, platform_account_id, saved_at DESC NULLS LAST, id ASC);

-- 2. collections: isolate imported and manual collections per platform account.
ALTER TABLE collections
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

UPDATE collections c
SET platform_account_id = pa.id
FROM platform_accounts pa
WHERE pa.user_id = c.user_id
  AND pa.platform = c.platform
  AND pa.slot = 'main'
  AND c.platform_account_id IS NULL;

ALTER TABLE collections
    ALTER COLUMN platform_account_id SET NOT NULL;

ALTER TABLE collections
    DROP CONSTRAINT collections_user_platform_name_key,
    ADD CONSTRAINT collections_user_account_name_key
        UNIQUE (user_id, platform_account_id, name);

CREATE INDEX idx_collections_user_account
    ON collections (user_id, platform_account_id);

-- 3. import_batches: scope import freshness and sync history per platform account.
ALTER TABLE import_batches
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

UPDATE import_batches ib
SET platform_account_id = pa.id
FROM platform_accounts pa
WHERE pa.user_id = ib.user_id
  AND pa.platform = ib.platform
  AND pa.slot = 'main'
  AND ib.platform_account_id IS NULL;

ALTER TABLE import_batches
    ALTER COLUMN platform_account_id SET NOT NULL;

CREATE INDEX idx_import_batches_user_account
    ON import_batches (user_id, platform_account_id, completed_at DESC NULLS LAST);

-- 4. platform_connections: allow one X OAuth connection per platform account while preventing
--    the same external X account from being attached to both Main and Alt for the same user.
ALTER TABLE platform_connections
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

UPDATE platform_connections pc
SET platform_account_id = pa.id
FROM platform_accounts pa
WHERE pa.user_id = pc.user_id
  AND pa.platform = pc.platform
  AND pa.slot = 'main'
  AND pc.platform_account_id IS NULL;

ALTER TABLE platform_connections
    ALTER COLUMN platform_account_id SET NOT NULL;

ALTER TABLE platform_connections
    DROP CONSTRAINT platform_connections_user_id_platform_key,
    ADD CONSTRAINT platform_connections_account_key
        UNIQUE (platform_account_id),
    ADD CONSTRAINT platform_connections_user_platform_external_user_key
        UNIQUE (user_id, platform, external_user_id);

-- 5. platform_oauth_states: record target account for in-flight OAuth handshakes (nullable for
--    backward compatibility with any state rows created prior to this migration).
ALTER TABLE platform_oauth_states
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

-- 6. youtube_synced_playlists: isolate linked YouTube playlists per platform account.
ALTER TABLE youtube_synced_playlists
    ADD COLUMN platform_account_id UUID REFERENCES platform_accounts(id) ON DELETE CASCADE;

UPDATE youtube_synced_playlists ysp
SET platform_account_id = pa.id
FROM platform_accounts pa
WHERE pa.user_id = ysp.user_id
  AND pa.platform = 'youtube'
  AND pa.slot = 'main'
  AND ysp.platform_account_id IS NULL;

ALTER TABLE youtube_synced_playlists
    ALTER COLUMN platform_account_id SET NOT NULL;

ALTER TABLE youtube_synced_playlists
    DROP CONSTRAINT youtube_synced_playlists_user_id_playlist_id_key,
    ADD CONSTRAINT youtube_synced_playlists_user_account_playlist_key
        UNIQUE (user_id, platform_account_id, playlist_id);

CREATE INDEX idx_youtube_synced_playlists_user_account
    ON youtube_synced_playlists (user_id, platform_account_id, created_at DESC);
