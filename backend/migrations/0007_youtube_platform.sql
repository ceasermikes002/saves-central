-- Add YouTube as a supported platform for Google Takeout playlist CSV imports.

ALTER TABLE saved_items
    DROP CONSTRAINT IF EXISTS saved_items_platform_check,
    ADD CONSTRAINT saved_items_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube'));

ALTER TABLE collections
    DROP CONSTRAINT IF EXISTS collections_platform_check,
    ADD CONSTRAINT collections_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube'));

ALTER TABLE import_batches
    DROP CONSTRAINT IF EXISTS import_batches_platform_check,
    ADD CONSTRAINT import_batches_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube'));
