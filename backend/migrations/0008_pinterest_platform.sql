-- Add Pinterest as a supported platform for Subject Access Request (SAR) HTML pin exports.

ALTER TABLE saved_items
    DROP CONSTRAINT IF EXISTS saved_items_platform_check,
    ADD CONSTRAINT saved_items_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube', 'pinterest'));

ALTER TABLE collections
    DROP CONSTRAINT IF EXISTS collections_platform_check,
    ADD CONSTRAINT collections_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube', 'pinterest'));

ALTER TABLE import_batches
    DROP CONSTRAINT IF EXISTS import_batches_platform_check,
    ADD CONSTRAINT import_batches_platform_check
        CHECK (platform IN ('instagram', 'x', 'tiktok', 'youtube', 'pinterest'));
