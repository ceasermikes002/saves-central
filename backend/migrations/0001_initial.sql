CREATE TABLE saved_items (
    id UUID PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform = 'instagram'),
    identity_key TEXT NOT NULL,
    external_id TEXT,
    url TEXT NOT NULL,
    canonical_url TEXT NOT NULL,
    caption TEXT,
    title TEXT,
    hashtags TEXT[] NOT NULL DEFAULT '{}',
    owner_name TEXT,
    owner_username TEXT,
    owner_url TEXT,
    saved_at TIMESTAMPTZ,
    raw_data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (platform, identity_key)
);

CREATE TABLE collections (
    id UUID PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform = 'instagram'),
    name TEXT NOT NULL,
    source_name TEXT NOT NULL,
    type TEXT,
    privacy TEXT,
    updated_at_source TIMESTAMPTZ,
    raw_data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (platform, name)
);

CREATE TABLE saved_item_collections (
    saved_item_id UUID NOT NULL REFERENCES saved_items(id) ON DELETE CASCADE,
    collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (saved_item_id, collection_id)
);

CREATE TABLE import_batches (
    id UUID PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform = 'instagram'),
    status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
    total_items INTEGER,
    total_collections INTEGER,
    imported_items INTEGER,
    imported_collections INTEGER,
    discrepancies JSONB NOT NULL DEFAULT '[]'::jsonb,
    error_message TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);