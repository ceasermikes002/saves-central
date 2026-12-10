-- Accent-insensitive text folding helper for PostgreSQL 13+ search queries.
-- Uses built-in Unicode NFD decomposition + combining-diacritic stripping (no extensions required)
-- so queries like "cafe" match "Café" and "café" matches "cafe" identically in any schema.
CREATE OR REPLACE FUNCTION fold_search_text(input TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT translate(
        regexp_replace(normalize(COALESCE(input, ''), NFD), E'[\u0300-\u036f]', '', 'g'),
        'øØłŁđĐ',
        'oOlLdD'
    );
$$;
