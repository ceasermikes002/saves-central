-- YouTube Data API v3 playlist sync tracking for user-linked public/unlisted playlists.
--
-- Keeps linked playlist sync state, per-playlist manual cooldown clocks, and scheduled sync
-- windows isolated from Google Takeout CSV imports and user-created manual collections.

CREATE TABLE youtube_synced_playlists (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    playlist_id TEXT NOT NULL,
    playlist_title TEXT NOT NULL,
    channel_title TEXT,
    privacy_status TEXT,
    thumbnail_url TEXT,
    collection_id UUID REFERENCES collections(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'error')),
    item_count INTEGER NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMPTZ,
    last_manual_sync_at TIMESTAMPTZ,
    next_scheduled_sync_at TIMESTAMPTZ,
    sync_in_progress BOOLEAN NOT NULL DEFAULT FALSE,
    last_sync_error TEXT,
    last_batch_id UUID REFERENCES import_batches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, playlist_id)
);

CREATE INDEX idx_youtube_synced_playlists_user
    ON youtube_synced_playlists (user_id, created_at DESC);

CREATE INDEX idx_youtube_synced_playlists_due_sync
    ON youtube_synced_playlists (status, next_scheduled_sync_at)
    WHERE sync_in_progress = FALSE;
