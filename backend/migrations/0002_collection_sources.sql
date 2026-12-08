ALTER TABLE collections
    ADD COLUMN source TEXT NOT NULL DEFAULT 'import'
        CHECK (source IN ('import', 'manual'));

ALTER TABLE saved_item_collections
    ADD COLUMN source TEXT NOT NULL DEFAULT 'import'
        CHECK (source IN ('import', 'manual'));

CREATE INDEX idx_saved_items_platform_saved_at_id
    ON saved_items (platform, saved_at DESC NULLS LAST, id ASC);

CREATE INDEX idx_saved_item_collections_collection_source
    ON saved_item_collections (collection_id, source);

CREATE INDEX idx_saved_item_collections_item_source
    ON saved_item_collections (saved_item_id, source);
