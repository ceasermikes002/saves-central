-- Supports cross-platform "All saves" listing ordered by saved_at DESC NULLS LAST, id ASC.
CREATE INDEX IF NOT EXISTS idx_saved_items_user_saved_at_id
    ON saved_items (user_id, saved_at DESC NULLS LAST, id ASC);
