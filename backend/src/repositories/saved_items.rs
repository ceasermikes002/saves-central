//! PostgreSQL queries for cross-platform library browsing and full-library search.

use crate::{
    ai_search::{AiSearchCandidate, STABLE_AI_SEARCH_PREFIX_LIMIT},
    platforms::instagram::collections::{
        ItemCursor, decode_cursor, encode_cursor, escape_like_pattern,
    },
    repositories::collections::{OTHER_COLLECTION_ID, PageInfo, RepoError},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, types::Json};
use uuid::Uuid;

/// Default page size for the multi-column "All saves" grid.
pub const DEFAULT_ALL_SAVES_PER_PAGE: i64 = 24;

/// Parses an optional platform filter where `None`, `""`, or `"all"` means every platform.
pub fn parse_optional_platform(raw: Option<&str>) -> Result<Option<&'static str>, RepoError> {
    match raw.map(str::trim) {
        None | Some("") | Some("all") => Ok(None),
        Some("instagram") => Ok(Some("instagram")),
        Some("x") => Ok(Some("x")),
        Some("youtube") => Ok(Some("youtube")),
        Some("pinterest") => Ok(Some("pinterest")),
        Some("tiktok") => Ok(Some("tiktok")),
        Some(other) => Err(RepoError::BadRequest(format!(
            "Unsupported platform '{other}'; expected 'all', 'instagram', 'x', 'youtube', 'pinterest', or 'tiktok'"
        ))),
    }
}

/// Collection badge metadata attached to each item in cross-platform library results.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemCollectionRef {
    pub id: String,
    pub name: String,
    pub source: String,
}

/// Saved item returned by the library-wide `GET /api/v1/items` endpoint.
#[derive(Serialize)]
pub struct LibraryItemResponse {
    pub id: Uuid,
    pub platform: String,
    pub external_id: Option<String>,
    pub url: String,
    pub canonical_url: String,
    pub caption: Option<String>,
    pub title: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
    pub collections: Vec<ItemCollectionRef>,
    pub raw_data: Value,
}

#[derive(sqlx::FromRow)]
struct LibraryItemRow {
    id: Uuid,
    platform: String,
    external_id: Option<String>,
    url: String,
    canonical_url: String,
    caption: Option<String>,
    title: Option<String>,
    hashtags: Vec<String>,
    owner_name: Option<String>,
    owner_username: Option<String>,
    owner_url: Option<String>,
    saved_at: Option<DateTime<Utc>>,
    collections: Json<Vec<ItemCollectionRef>>,
    raw_data: Value,
}

/// Per-platform match counts for the current search/collection scope (independent of active platform filter).
#[derive(sqlx::FromRow, Serialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlatformItemCounts {
    pub total: i64,
    pub instagram: i64,
    pub x: i64,
    pub youtube: i64,
    pub pinterest: i64,
    pub tiktok: i64,
}

/// Paginated cross-platform library response with live per-platform counts.
#[derive(Serialize)]
pub struct LibraryItemsResponse {
    pub items: Vec<LibraryItemResponse>,
    pub counts: PlatformItemCounts,
    pub pagination: PageInfo,
    pub ai_search_enabled: bool,
}

/// Filter and pagination parameters for `GET /api/v1/items`.
pub struct ListSavedItemsParams {
    pub platform: Option<String>,
    pub collection_id: Option<String>,
    pub query: Option<String>,
    pub page: Option<i64>,
    pub per_page: Option<i64>,
    pub cursor: Option<String>,
}

enum CollectionFilter {
    Any,
    Unassigned,
    Id(Uuid),
}

fn parse_collection_filter(raw: Option<&str>) -> Result<CollectionFilter, RepoError> {
    match raw.map(str::trim) {
        None | Some("") => Ok(CollectionFilter::Any),
        Some(OTHER_COLLECTION_ID) => Ok(CollectionFilter::Unassigned),
        Some(value) => Uuid::parse_str(value)
            .map(CollectionFilter::Id)
            .map_err(|_| {
                RepoError::BadRequest("collection_id must be a UUID or 'other'".to_owned())
            }),
    }
}

/// Lists and searches saved items across all platforms for `user_id`.
///
/// Search matches case-insensitively across caption, title, owner name/username, hashtags,
/// and collection names. Platform counts reflect the active search/collection query across
/// every platform so filter pills always display accurate totals.
pub async fn list_saved_items(
    pool: &PgPool,
    user_id: i64,
    params: ListSavedItemsParams,
) -> Result<LibraryItemsResponse, RepoError> {
    let platform_filter = parse_optional_platform(params.platform.as_deref())?;
    let collection_filter = parse_collection_filter(params.collection_id.as_deref())?;

    let page = params.page.unwrap_or(1);
    let per_page = params.per_page.unwrap_or(DEFAULT_ALL_SAVES_PER_PAGE);
    if page < 1 || !(1..=100).contains(&per_page) {
        return Err(RepoError::BadRequest(
            "page must be at least 1 and per_page must be between 1 and 100".to_owned(),
        ));
    }

    let cursor: Option<ItemCursor> = match params.cursor.as_deref().map(str::trim) {
        Some(raw) if !raw.is_empty() => {
            if params.page.is_some_and(|p| p != 1) {
                return Err(RepoError::BadRequest(
                    "cursor cannot be combined with page > 1".to_owned(),
                ));
            }
            Some(decode_cursor(raw).map_err(RepoError::BadRequest)?)
        }
        _ => None,
    };

    let offset = (page - 1)
        .checked_mul(per_page)
        .ok_or_else(|| RepoError::BadRequest("page is too large".to_owned()))?;

    let search_pattern: Option<String> = params
        .query
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{}%", escape_like_pattern(value)));

    let (filter_unassigned, filter_collection_uuid) = match collection_filter {
        CollectionFilter::Any => (false, None),
        CollectionFilter::Unassigned => (true, None),
        CollectionFilter::Id(id) => (false, Some(id)),
    };

    let counts = sqlx::query_as::<_, PlatformItemCounts>(
        r#"
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE si.platform = 'instagram') AS instagram,
               COUNT(*) FILTER (WHERE si.platform = 'x') AS x,
               COUNT(*) FILTER (WHERE si.platform = 'youtube') AS youtube,
               COUNT(*) FILTER (WHERE si.platform = 'pinterest') AS pinterest,
               COUNT(*) FILTER (WHERE si.platform = 'tiktok') AS tiktok
        FROM saved_items si
        WHERE si.user_id = $1
          AND (
              NOT $2
              OR NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              )
          )
          AND (
              $3::uuid IS NULL
              OR EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $3
              )
          )
          AND (
              $4::text IS NULL
              OR fold_search_text(si.caption) ILIKE fold_search_text($4) ESCAPE '\'
              OR fold_search_text(si.title) ILIKE fold_search_text($4) ESCAPE '\'
              OR fold_search_text(si.owner_name) ILIKE fold_search_text($4) ESCAPE '\'
              OR fold_search_text(si.owner_username) ILIKE fold_search_text($4) ESCAPE '\'
              OR EXISTS (
                  SELECT 1 FROM unnest(si.hashtags) AS tag
                  WHERE fold_search_text(tag) ILIKE fold_search_text($4) ESCAPE '\'
              )
              OR EXISTS (
                  SELECT 1
                  FROM saved_item_collections sic
                  INNER JOIN collections c ON c.id = sic.collection_id
                  WHERE sic.saved_item_id = si.id
                    AND fold_search_text(c.name) ILIKE fold_search_text($4) ESCAPE '\'
              )
          )
        "#,
    )
    .bind(user_id)
    .bind(filter_unassigned)
    .bind(filter_collection_uuid)
    .bind(&search_pattern)
    .fetch_one(pool)
    .await?;

    let total_items = match platform_filter {
        None => counts.total,
        Some("instagram") => counts.instagram,
        Some("x") => counts.x,
        Some("youtube") => counts.youtube,
        Some("pinterest") => counts.pinterest,
        Some("tiktok") => counts.tiktok,
        Some(_) => 0,
    };

    let has_cursor = cursor.is_some();
    let cursor_has_ts = cursor.as_ref().is_some_and(|c| c.saved_at.is_some());
    let cursor_ts = cursor.as_ref().and_then(|c| c.saved_at);
    let cursor_id = cursor.as_ref().map(|c| c.id);
    let fetch_limit = if has_cursor { per_page + 1 } else { per_page };
    let fetch_offset = if has_cursor { 0 } else { offset };

    let mut rows = sqlx::query_as::<_, LibraryItemRow>(
        r#"
        SELECT si.id,
               si.platform,
               si.external_id,
               si.url,
               si.canonical_url,
               si.caption,
               si.title,
               si.hashtags,
               si.owner_name,
               si.owner_username,
               si.owner_url,
               si.saved_at,
               COALESCE(
                   (
                       SELECT jsonb_agg(
                           jsonb_build_object(
                               'id', c.id::text,
                               'name', c.name,
                               'source', c.source
                           )
                           ORDER BY c.name
                       )
                       FROM saved_item_collections sic
                       INNER JOIN collections c ON c.id = sic.collection_id
                       WHERE sic.saved_item_id = si.id
                   ),
                   '[]'::jsonb
               ) AS collections,
               si.raw_data
        FROM saved_items si
        WHERE si.user_id = $1
          AND ($2::text IS NULL OR si.platform = $2)
          AND (
              NOT $3
              OR NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              )
          )
          AND (
              $4::uuid IS NULL
              OR EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $4
              )
          )
          AND (
              $5::text IS NULL
              OR fold_search_text(si.caption) ILIKE fold_search_text($5) ESCAPE '\'
              OR fold_search_text(si.title) ILIKE fold_search_text($5) ESCAPE '\'
              OR fold_search_text(si.owner_name) ILIKE fold_search_text($5) ESCAPE '\'
              OR fold_search_text(si.owner_username) ILIKE fold_search_text($5) ESCAPE '\'
              OR EXISTS (
                  SELECT 1 FROM unnest(si.hashtags) AS tag
                  WHERE fold_search_text(tag) ILIKE fold_search_text($5) ESCAPE '\'
              )
              OR EXISTS (
                  SELECT 1
                  FROM saved_item_collections sic
                  INNER JOIN collections c ON c.id = sic.collection_id
                  WHERE sic.saved_item_id = si.id
                    AND fold_search_text(c.name) ILIKE fold_search_text($5) ESCAPE '\'
              )
          )
          AND (
              NOT $6
              OR ($7 AND (
                  si.saved_at < $8
                  OR (si.saved_at = $8 AND si.id > $9)
                  OR si.saved_at IS NULL
              ))
              OR (NOT $7 AND si.saved_at IS NULL AND si.id > $9)
          )
        ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
        LIMIT $10 OFFSET $11
        "#,
    )
    .bind(user_id)
    .bind(platform_filter)
    .bind(filter_unassigned)
    .bind(filter_collection_uuid)
    .bind(&search_pattern)
    .bind(has_cursor)
    .bind(cursor_has_ts)
    .bind(cursor_ts)
    .bind(cursor_id)
    .bind(fetch_limit)
    .bind(fetch_offset)
    .fetch_all(pool)
    .await?;

    let has_more = if has_cursor {
        if (rows.len() as i64) > per_page {
            rows.truncate(per_page as usize);
            true
        } else {
            false
        }
    } else {
        offset + (rows.len() as i64) < total_items
    };

    let next_cursor = if has_more {
        rows.last().map(|item| encode_cursor(item.saved_at, item.id))
    } else {
        None
    };

    let items = rows
        .into_iter()
        .map(|row| LibraryItemResponse {
            id: row.id,
            platform: row.platform,
            external_id: row.external_id,
            url: row.url,
            canonical_url: row.canonical_url,
            caption: row.caption,
            title: row.title,
            hashtags: row.hashtags,
            owner_name: row.owner_name,
            owner_username: row.owner_username,
            owner_url: row.owner_url,
            saved_at: row.saved_at,
            collections: row.collections.0,
            raw_data: row.raw_data,
        })
        .collect();

    let total_pages = total_items / per_page + i64::from(total_items % per_page != 0);

    Ok(LibraryItemsResponse {
        items,
        counts,
        pagination: PageInfo {
            page,
            per_page,
            total_items,
            total_pages,
            next_cursor,
            has_more,
        },
        ai_search_enabled: false,
    })
}

#[derive(sqlx::FromRow)]
struct AiCandidateRow {
    id: Uuid,
    platform: String,
    caption: Option<String>,
    title: Option<String>,
    hashtags: Vec<String>,
    owner_name: Option<String>,
    owner_username: Option<String>,
    saved_at: Option<DateTime<Utc>>,
    collections: Vec<String>,
    media_alt_texts: Vec<String>,
}

/// Fetches a compact catalog of saved items for context-aware AI search, scoped strictly to
/// `user_id` and the optional `platform_filter`.
///
/// Ordering is designed for Gemini 4 implicit prompt caching (95% discount on matching prefixes):
/// - When the entire scoped library fits within `limit`, items are returned in a deterministic,
///   query-independent append-stable order (`saved_at ASC NULLS FIRST, id ASC`) so consecutive
///   questions and newly appended saves preserve the exact same catalog prefix.
/// - When the library exceeds `limit`, the newest `STABLE_AI_SEARCH_PREFIX_LIMIT` items come first
///   in deterministic order to preserve prefix cache hits, followed by up to `limit - prefix`
///   keyword-matched older saves appended at the end right before the volatile user question.
pub async fn list_ai_search_candidates(
    pool: &PgPool,
    user_id: i64,
    platform_filter: Option<&str>,
    query_keywords: &[String],
    limit: i64,
) -> Result<(Vec<AiSearchCandidate>, i64), RepoError> {
    let total_in_scope: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items si
        WHERE si.user_id = $1
          AND ($2::text IS NULL OR si.platform = $2)
        "#,
    )
    .bind(user_id)
    .bind(platform_filter)
    .fetch_one(pool)
    .await?;

    if total_in_scope == 0 {
        return Ok((Vec::new(), 0));
    }

    let rows = if total_in_scope <= limit {
        // Entire library fits: keep order 100% independent of the user's query so Gemini's
        // implicit prefix cache hits across every consecutive search.
        sqlx::query_as::<_, AiCandidateRow>(
            r#"
            SELECT si.id,
                   si.platform,
                   si.caption,
                   si.title,
                   si.hashtags,
                   si.owner_name,
                   si.owner_username,
                   si.saved_at,
                   COALESCE(
                       (
                           SELECT ARRAY_AGG(c.name ORDER BY c.name)
                           FROM saved_item_collections sic
                           INNER JOIN collections c ON c.id = sic.collection_id
                           WHERE sic.saved_item_id = si.id
                       ),
                       '{}'::text[]
                   ) AS collections,
                   COALESCE(
                       (
                           SELECT ARRAY_AGG(m->>'alt_text')
                           FROM jsonb_array_elements(
                               CASE
                                   WHEN jsonb_typeof(si.raw_data->'media') = 'array'
                                   THEN si.raw_data->'media'
                                   ELSE '[]'::jsonb
                               END
                           ) AS m
                           WHERE COALESCE(m->>'alt_text', '') <> ''
                       ),
                       '{}'::text[]
                   ) AS media_alt_texts
            FROM saved_items si
            WHERE si.user_id = $1
              AND ($2::text IS NULL OR si.platform = $2)
            ORDER BY si.saved_at ASC NULLS FIRST, si.id ASC
            LIMIT $3
            "#,
        )
        .bind(user_id)
        .bind(platform_filter)
        .bind(limit)
        .fetch_all(pool)
        .await?
    } else {
        // Large library (> limit): keep a deterministic recent prefix first for cache reuse,
        // then append older keyword-matching saves after the prefix.
        let prefix_limit = STABLE_AI_SEARCH_PREFIX_LIMIT.min(limit);
        let tail_limit = (limit - prefix_limit).max(0);
        let like_patterns: Vec<String> = query_keywords
            .iter()
            .map(|kw| format!("%{}%", escape_like_pattern(kw)))
            .collect();

        sqlx::query_as::<_, AiCandidateRow>(
            r#"
            WITH stable_prefix AS (
                SELECT si.id,
                       si.platform,
                       si.caption,
                       si.title,
                       si.hashtags,
                       si.owner_name,
                       si.owner_username,
                       si.saved_at,
                       si.raw_data
                FROM saved_items si
                WHERE si.user_id = $1
                  AND ($2::text IS NULL OR si.platform = $2)
                ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
                LIMIT $4
            ),
            keyword_tail AS (
                SELECT si.id,
                       si.platform,
                       si.caption,
                       si.title,
                       si.hashtags,
                       si.owner_name,
                       si.owner_username,
                       si.saved_at,
                       si.raw_data
                FROM saved_items si
                WHERE si.user_id = $1
                  AND ($2::text IS NULL OR si.platform = $2)
                  AND NOT EXISTS (
                      SELECT 1 FROM stable_prefix sp WHERE sp.id = si.id
                  )
                ORDER BY
                    CASE
                        WHEN cardinality($3::text[]) > 0 AND EXISTS (
                            SELECT 1
                            FROM unnest($3::text[]) AS pat
                            WHERE fold_search_text(si.caption) ILIKE fold_search_text(pat) ESCAPE '\'
                               OR fold_search_text(si.title) ILIKE fold_search_text(pat) ESCAPE '\'
                               OR fold_search_text(si.owner_name) ILIKE fold_search_text(pat) ESCAPE '\'
                               OR fold_search_text(si.owner_username) ILIKE fold_search_text(pat) ESCAPE '\'
                               OR EXISTS (
                                   SELECT 1 FROM unnest(si.hashtags) AS tag
                                   WHERE fold_search_text(tag) ILIKE fold_search_text(pat) ESCAPE '\'
                               )
                               OR EXISTS (
                                   SELECT 1
                                   FROM saved_item_collections sic
                                   INNER JOIN collections c ON c.id = sic.collection_id
                                   WHERE sic.saved_item_id = si.id
                                     AND fold_search_text(c.name) ILIKE fold_search_text(pat) ESCAPE '\'
                               )
                        )
                        THEN 0
                        ELSE 1
                    END ASC,
                    si.saved_at DESC NULLS LAST,
                    si.id ASC
                LIMIT $5
            ),
            combined AS (
                SELECT 0 AS bucket, sp.* FROM stable_prefix sp
                UNION ALL
                SELECT 1 AS bucket, kt.* FROM keyword_tail kt
            )
            SELECT c_item.id,
                   c_item.platform,
                   c_item.caption,
                   c_item.title,
                   c_item.hashtags,
                   c_item.owner_name,
                   c_item.owner_username,
                   c_item.saved_at,
                   COALESCE(
                       (
                           SELECT ARRAY_AGG(col.name ORDER BY col.name)
                           FROM saved_item_collections sic
                           INNER JOIN collections col ON col.id = sic.collection_id
                           WHERE sic.saved_item_id = c_item.id
                       ),
                       '{}'::text[]
                   ) AS collections,
                   COALESCE(
                       (
                           SELECT ARRAY_AGG(m->>'alt_text')
                           FROM jsonb_array_elements(
                               CASE
                                   WHEN jsonb_typeof(c_item.raw_data->'media') = 'array'
                                   THEN c_item.raw_data->'media'
                                   ELSE '[]'::jsonb
                               END
                           ) AS m
                           WHERE COALESCE(m->>'alt_text', '') <> ''
                       ),
                       '{}'::text[]
                   ) AS media_alt_texts
            FROM combined c_item
            ORDER BY c_item.bucket ASC, c_item.saved_at ASC NULLS FIRST, c_item.id ASC
            "#,
        )
        .bind(user_id)
        .bind(platform_filter)
        .bind(&like_patterns)
        .bind(prefix_limit)
        .bind(tail_limit)
        .fetch_all(pool)
        .await?
    };

    let candidates = rows
        .into_iter()
        .map(|row| AiSearchCandidate {
            id: row.id,
            platform: row.platform,
            caption: row.caption,
            title: row.title,
            hashtags: row.hashtags,
            owner_name: row.owner_name,
            owner_username: row.owner_username,
            collections: row.collections,
            saved_at: row.saved_at,
            media_alt_texts: row.media_alt_texts,
        })
        .collect();

    Ok((candidates, total_in_scope))
}

/// Hydrates full `LibraryItemResponse` records for a set of authoritative `ids` owned by `user_id`.
pub async fn fetch_saved_items_by_ids(
    pool: &PgPool,
    user_id: i64,
    ids: &[Uuid],
) -> Result<Vec<LibraryItemResponse>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let rows = sqlx::query_as::<_, LibraryItemRow>(
        r#"
        SELECT si.id,
               si.platform,
               si.external_id,
               si.url,
               si.canonical_url,
               si.caption,
               si.title,
               si.hashtags,
               si.owner_name,
               si.owner_username,
               si.owner_url,
               si.saved_at,
               COALESCE(
                   (
                       SELECT jsonb_agg(
                           jsonb_build_object(
                               'id', c.id::text,
                               'name', c.name,
                               'source', c.source
                           )
                           ORDER BY c.name
                       )
                       FROM saved_item_collections sic
                       INNER JOIN collections c ON c.id = sic.collection_id
                       WHERE sic.saved_item_id = si.id
                   ),
                   '[]'::jsonb
               ) AS collections,
               si.raw_data
        FROM saved_items si
        WHERE si.user_id = $1
          AND si.id = ANY($2::uuid[])
        "#,
    )
    .bind(user_id)
    .bind(ids)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| LibraryItemResponse {
            id: row.id,
            platform: row.platform,
            external_id: row.external_id,
            url: row.url,
            canonical_url: row.canonical_url,
            caption: row.caption,
            title: row.title,
            hashtags: row.hashtags,
            owner_name: row.owner_name,
            owner_username: row.owner_username,
            owner_url: row.owner_url,
            saved_at: row.saved_at,
            collections: row.collections.0,
            raw_data: row.raw_data,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_optional_platform_filters() {
        assert_eq!(parse_optional_platform(None).ok(), Some(None));
        assert_eq!(parse_optional_platform(Some("")).ok(), Some(None));
        assert_eq!(parse_optional_platform(Some("all")).ok(), Some(None));
        assert_eq!(
            parse_optional_platform(Some("instagram")).ok(),
            Some(Some("instagram"))
        );
        assert_eq!(parse_optional_platform(Some("x")).ok(), Some(Some("x")));
        assert_eq!(
            parse_optional_platform(Some("youtube")).ok(),
            Some(Some("youtube"))
        );
        assert_eq!(
            parse_optional_platform(Some("tiktok")).ok(),
            Some(Some("tiktok"))
        );
        assert!(parse_optional_platform(Some("reddit")).is_err());
    }

    #[test]
    fn parses_collection_filter_values() {
        assert!(matches!(
            parse_collection_filter(None),
            Ok(CollectionFilter::Any)
        ));
        assert!(matches!(
            parse_collection_filter(Some("other")),
            Ok(CollectionFilter::Unassigned)
        ));
        let id = Uuid::new_v4();
        assert!(matches!(
            parse_collection_filter(Some(&id.to_string())),
            Ok(CollectionFilter::Id(parsed)) if parsed == id
        ));
        assert!(parse_collection_filter(Some("not-a-uuid")).is_err());
    }
}
