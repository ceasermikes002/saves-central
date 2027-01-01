//! PostgreSQL queries for cross-platform library browsing and full-library search.

use crate::{
    ai_search::{AiSearchCandidate, STABLE_AI_SEARCH_PREFIX_LIMIT},
    platforms::instagram::collections::{
        ItemCursor, decode_cursor, encode_cursor, escape_like_pattern,
    },
    repositories::{
        collections::{OTHER_COLLECTION_ID, PageInfo, RepoError},
        platform_accounts::{
            ResolvedPlatformAccount, SLOT_ALT, account_collections_lock_key, ensure_main_account,
            parse_account_slot, resolve_account_by_id,
        },
    },
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, types::Json};
use std::time::Duration;
use url::Url;
use uuid::Uuid;

/// Default page size for the multi-column "All saves" grid.
pub const DEFAULT_ALL_SAVES_PER_PAGE: i64 = 24;

const MAX_MANUAL_URL_CHARS: usize = 2048;
const MAX_MANUAL_CAPTION_CHARS: usize = 4000;
const MAX_MANUAL_TITLE_CHARS: usize = 500;
const MAX_SHORT_URL_REDIRECT_HOPS: usize = 5;
const SHORT_URL_RESOLVE_TIMEOUT: Duration = Duration::from_secs(3);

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
    pub platform_account_id: Uuid,
    pub account_slot: String,
    pub account_label: String,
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
    platform_account_id: Uuid,
    account_slot: String,
    account_label: String,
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
    pub account_id: Option<Uuid>,
    pub account_slot: Option<String>,
    pub collection_id: Option<String>,
    pub query: Option<String>,
    pub page: Option<i64>,
    pub per_page: Option<i64>,
    pub cursor: Option<String>,
}

/// Resolved account isolation scope for cross-platform browsing and AI search.
///
/// Enforces that `Main` and `Alt` saves are never mixed in All Saves or AI Search.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountScope {
    /// Restrict results to one specific platform account UUID.
    AccountId(Uuid),
    /// Restrict results across platforms to a single slot (`"main"` or `"alt"`).
    Slot(&'static str),
}

impl AccountScope {
    fn as_query_filters(self) -> (Option<Uuid>, Option<&'static str>) {
        match self {
            Self::AccountId(id) => (Some(id), None),
            Self::Slot(slot) => (None, Some(slot)),
        }
    }

    /// Returns `true` when `item` belongs to this resolved account scope.
    pub fn matches(self, item: &LibraryItemResponse) -> bool {
        match self {
            Self::AccountId(id) => item.platform_account_id == id,
            Self::Slot(slot) => item.account_slot == slot,
        }
    }
}

/// Resolves and validates the requested account scope (`account_id` or `account_slot`) for
/// `user_id`, rejecting cross-platform mismatches and unauthorized account IDs.
pub async fn resolve_account_scope(
    pool: &PgPool,
    user_id: i64,
    platform_filter: Option<&str>,
    account_id: Option<Uuid>,
    account_slot: Option<&str>,
) -> Result<AccountScope, RepoError> {
    if let Some(id) = account_id {
        let resolved = resolve_account_by_id(pool, user_id, id).await?;
        if let Some(expected_platform) = platform_filter
            && resolved.platform != expected_platform
        {
            return Err(RepoError::BadRequest(format!(
                "Platform account belongs to '{}', not '{expected_platform}'.",
                resolved.platform
            )));
        }
        Ok(AccountScope::AccountId(resolved.id))
    } else {
        let slot = parse_account_slot(account_slot)?;
        Ok(AccountScope::Slot(slot))
    }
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

/// Lists and searches saved items for `user_id`, strictly isolated by `account_id` or
/// `account_slot` (`"main"` by default so `Main` and `Alt` saves are never mixed).
///
/// Search matches case-insensitively across caption, title, owner name/username, hashtags,
/// and collection names. Platform counts reflect the active account/search/collection scope
/// across platforms so filter pills always display accurate isolated totals.
pub async fn list_saved_items(
    pool: &PgPool,
    user_id: i64,
    params: ListSavedItemsParams,
) -> Result<LibraryItemsResponse, RepoError> {
    let platform_filter = parse_optional_platform(params.platform.as_deref())?;
    let account_scope = resolve_account_scope(
        pool,
        user_id,
        platform_filter,
        params.account_id,
        params.account_slot.as_deref(),
    )
    .await?;
    let (scope_account_id, scope_slot) = account_scope.as_query_filters();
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
        INNER JOIN platform_accounts pa
            ON pa.id = si.platform_account_id
           AND pa.user_id = si.user_id
        WHERE si.user_id = $1
          AND ($2::uuid IS NULL OR si.platform_account_id = $2)
          AND ($3::text IS NULL OR pa.slot = $3)
          AND (
              NOT $4
              OR NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              )
          )
          AND (
              $5::uuid IS NULL
              OR EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $5
              )
          )
          AND (
              $6::text IS NULL
              OR fold_search_text(si.caption) ILIKE fold_search_text($6) ESCAPE '\'
              OR fold_search_text(si.title) ILIKE fold_search_text($6) ESCAPE '\'
              OR fold_search_text(si.owner_name) ILIKE fold_search_text($6) ESCAPE '\'
              OR fold_search_text(si.owner_username) ILIKE fold_search_text($6) ESCAPE '\'
              OR EXISTS (
                  SELECT 1 FROM unnest(si.hashtags) AS tag
                  WHERE fold_search_text(tag) ILIKE fold_search_text($6) ESCAPE '\'
              )
              OR EXISTS (
                  SELECT 1
                  FROM saved_item_collections sic
                  INNER JOIN collections c ON c.id = sic.collection_id
                  WHERE sic.saved_item_id = si.id
                    AND fold_search_text(c.name) ILIKE fold_search_text($6) ESCAPE '\'
              )
          )
        "#,
    )
    .bind(user_id)
    .bind(scope_account_id)
    .bind(scope_slot)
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
               si.platform_account_id,
               pa.slot AS account_slot,
               pa.label AS account_label,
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
        INNER JOIN platform_accounts pa
            ON pa.id = si.platform_account_id
           AND pa.user_id = si.user_id
        WHERE si.user_id = $1
          AND ($2::text IS NULL OR si.platform = $2)
          AND ($3::uuid IS NULL OR si.platform_account_id = $3)
          AND ($4::text IS NULL OR pa.slot = $4)
          AND (
              NOT $5
              OR NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              )
          )
          AND (
              $6::uuid IS NULL
              OR EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $6
              )
          )
          AND (
              $7::text IS NULL
              OR fold_search_text(si.caption) ILIKE fold_search_text($7) ESCAPE '\'
              OR fold_search_text(si.title) ILIKE fold_search_text($7) ESCAPE '\'
              OR fold_search_text(si.owner_name) ILIKE fold_search_text($7) ESCAPE '\'
              OR fold_search_text(si.owner_username) ILIKE fold_search_text($7) ESCAPE '\'
              OR EXISTS (
                  SELECT 1 FROM unnest(si.hashtags) AS tag
                  WHERE fold_search_text(tag) ILIKE fold_search_text($7) ESCAPE '\'
              )
              OR EXISTS (
                  SELECT 1
                  FROM saved_item_collections sic
                  INNER JOIN collections c ON c.id = sic.collection_id
                  WHERE sic.saved_item_id = si.id
                    AND fold_search_text(c.name) ILIKE fold_search_text($7) ESCAPE '\'
              )
          )
          AND (
              NOT $8
              OR ($9 AND (
                  si.saved_at < $10
                  OR (si.saved_at = $10 AND si.id > $11)
                  OR si.saved_at IS NULL
              ))
              OR (NOT $9 AND si.saved_at IS NULL AND si.id > $11)
          )
        ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
        LIMIT $12 OFFSET $13
        "#,
    )
    .bind(user_id)
    .bind(platform_filter)
    .bind(scope_account_id)
    .bind(scope_slot)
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
            platform_account_id: row.platform_account_id,
            account_slot: row.account_slot,
            account_label: row.account_label,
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
/// `user_id`, the optional `platform_filter`, and the active sub-account (`account_id` or
/// `account_slot`) so `Main` and `Alt` saves are never mixed.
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
    account_id: Option<Uuid>,
    account_slot: &str,
    query_keywords: &[String],
    limit: i64,
) -> Result<(Vec<AiSearchCandidate>, i64), RepoError> {
    let account_scope = resolve_account_scope(
        pool,
        user_id,
        platform_filter,
        account_id,
        Some(account_slot),
    )
    .await?;
    let (scope_account_id, scope_slot) = account_scope.as_query_filters();

    let total_in_scope: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items si
        INNER JOIN platform_accounts pa
            ON pa.id = si.platform_account_id
           AND pa.user_id = si.user_id
        WHERE si.user_id = $1
          AND ($2::text IS NULL OR si.platform = $2)
          AND ($3::uuid IS NULL OR si.platform_account_id = $3)
          AND ($4::text IS NULL OR pa.slot = $4)
        "#,
    )
    .bind(user_id)
    .bind(platform_filter)
    .bind(scope_account_id)
    .bind(scope_slot)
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
            INNER JOIN platform_accounts pa
                ON pa.id = si.platform_account_id
               AND pa.user_id = si.user_id
            WHERE si.user_id = $1
              AND ($2::text IS NULL OR si.platform = $2)
              AND ($3::uuid IS NULL OR si.platform_account_id = $3)
              AND ($4::text IS NULL OR pa.slot = $4)
            ORDER BY si.saved_at ASC NULLS FIRST, si.id ASC
            LIMIT $5
            "#,
        )
        .bind(user_id)
        .bind(platform_filter)
        .bind(scope_account_id)
        .bind(scope_slot)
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
                INNER JOIN platform_accounts pa
                    ON pa.id = si.platform_account_id
                   AND pa.user_id = si.user_id
                WHERE si.user_id = $1
                  AND ($2::text IS NULL OR si.platform = $2)
                  AND ($3::uuid IS NULL OR si.platform_account_id = $3)
                  AND ($4::text IS NULL OR pa.slot = $4)
                ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
                LIMIT $6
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
                INNER JOIN platform_accounts pa
                    ON pa.id = si.platform_account_id
                   AND pa.user_id = si.user_id
                WHERE si.user_id = $1
                  AND ($2::text IS NULL OR si.platform = $2)
                  AND ($3::uuid IS NULL OR si.platform_account_id = $3)
                  AND ($4::text IS NULL OR pa.slot = $4)
                  AND NOT EXISTS (
                      SELECT 1 FROM stable_prefix sp WHERE sp.id = si.id
                  )
                ORDER BY
                    CASE
                        WHEN cardinality($5::text[]) > 0 AND EXISTS (
                            SELECT 1
                            FROM unnest($5::text[]) AS pat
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
                LIMIT $7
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
        .bind(scope_account_id)
        .bind(scope_slot)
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
               si.platform_account_id,
               pa.slot AS account_slot,
               pa.label AS account_label,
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
        INNER JOIN platform_accounts pa
            ON pa.id = si.platform_account_id
           AND pa.user_id = si.user_id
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
            platform_account_id: row.platform_account_id,
            account_slot: row.account_slot,
            account_label: row.account_label,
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

/// Normalized platform identity and canonical URL derived from a manually shared link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedPlatformUrl {
    pub platform: &'static str,
    pub identity_key: String,
    pub external_id: Option<String>,
    pub canonical_url: String,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
}

/// Parameters for manually saving a URL via `POST /api/v1/items`.
pub struct CreateManualSavedItemParams {
    pub url: String,
    pub account_id: Option<Uuid>,
    pub account_slot: Option<String>,
    pub collection_id: Option<String>,
    pub caption: Option<String>,
    pub title: Option<String>,
}

/// Outcome of `POST /api/v1/items`, distinguishing newly inserted rows from idempotent upserts.
#[derive(Serialize)]
pub struct CreateManualSavedItemResult {
    pub item: LibraryItemResponse,
    pub created: bool,
}

fn is_valid_youtube_video_id(value: &str) -> bool {
    let len = value.len();
    (6..=32).contains(&len)
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn is_pinterest_host(host: &str) -> bool {
    if host == "pin.it" || host == "www.pin.it" || host == "pinterest.com" {
        return true;
    }
    let labels: Vec<&str> = host.split('.').collect();
    // Matches `www.pinterest.com`, `m.pinterest.com`, `uk.pinterest.com`,
    // `pinterest.co.uk`, `www.pinterest.de`, `pinterest.com.au`, etc.
    let Some(pin_index) = labels.iter().position(|label| *label == "pinterest") else {
        return false;
    };
    let trailing_count = labels.len() - pin_index - 1;
    let valid_prefix = match pin_index {
        0 => true,
        1 => {
            let sub = labels[0];
            sub == "www" || sub == "m" || (sub.len() == 2 && sub.bytes().all(|b| b.is_ascii_lowercase()))
        }
        _ => false,
    };
    valid_prefix
        && (1..=2).contains(&trailing_count)
        && labels[pin_index + 1..]
            .iter()
            .all(|part| (2..=4).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_lowercase()))
}

fn extract_pinterest_pin_id(segments: &[&str]) -> Option<String> {
    let raw = segments
        .windows(2)
        .find(|pair| pair[0] == "pin")
        .map(|pair| pair[1])?;
    let trimmed = raw.trim_end_matches('/');
    if !trimmed.is_empty() && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Some(trimmed.to_owned());
    }
    // Pinterest SEO URLs sometimes format pin paths as `/pin/my-title--123456789/`.
    if let Some((_, digits)) = trimmed.rsplit_once("--")
        && !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
    {
        return Some(digits.to_owned());
    }
    None
}

/// Detects the supported platform for `raw_url` and produces a deterministic canonical URL and
/// `identity_key` matching each platform importer so manual quick-saves deduplicate cleanly
/// against archive imports and OAuth syncs.
pub fn detect_and_canonicalize_url(raw_url: &str) -> Result<DetectedPlatformUrl, RepoError> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err(RepoError::BadRequest("Enter a URL to save.".to_owned()));
    }
    if trimmed.chars().count() > MAX_MANUAL_URL_CHARS {
        return Err(RepoError::BadRequest(format!(
            "URL must be {MAX_MANUAL_URL_CHARS} characters or fewer."
        )));
    }

    let parsed = Url::parse(trimmed)
        .map_err(|_| RepoError::BadRequest("Enter a valid http:// or https:// URL.".to_owned()))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(RepoError::BadRequest(
            "Only http:// and https:// URLs can be saved.".to_owned(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(RepoError::BadRequest(
            "URLs with embedded credentials are not allowed.".to_owned(),
        ));
    }

    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| RepoError::BadRequest("URL must include a valid host.".to_owned()))?;
    let segments: Vec<&str> = parsed
        .path_segments()
        .map(|iter| iter.filter(|seg| !seg.is_empty()).collect())
        .unwrap_or_default();

    if matches!(
        host.as_str(),
        "instagram.com" | "www.instagram.com" | "m.instagram.com" | "instagr.am" | "www.instagr.am"
    ) {
        let mut canonical = parsed.clone();
        let _ = canonical.set_scheme("https");
        let _ = canonical.set_host(Some("www.instagram.com"));
        canonical.set_query(None);
        canonical.set_fragment(None);
        let clean_path = canonical.path().trim_end_matches('/');
        canonical.set_path(&format!("{clean_path}/"));
        let canonical_url = canonical.to_string();

        // `/share/...` URLs carry an opaque redirect token rather than the real shortcode;
        // leave `external_id` empty so `resolve_short_share_url` expands them first.
        let shortcode = if segments.first().copied() == Some("share") {
            None
        } else {
            segments
                .windows(2)
                .find(|pair| matches!(pair[0], "p" | "reel" | "reels" | "tv"))
                .map(|pair| pair[1].to_owned())
        };
        let identity_key = shortcode
            .as_ref()
            .map(|code| format!("instagram:{code}"))
            .unwrap_or_else(|| format!("url:{canonical_url}"));

        return Ok(DetectedPlatformUrl {
            platform: "instagram",
            identity_key,
            external_id: shortcode,
            canonical_url,
            owner_username: None,
            owner_url: None,
        });
    }

    if matches!(
        host.as_str(),
        "x.com"
            | "www.x.com"
            | "mobile.x.com"
            | "twitter.com"
            | "www.twitter.com"
            | "mobile.twitter.com"
            | "fxtwitter.com"
            | "www.fxtwitter.com"
            | "vxtwitter.com"
            | "www.vxtwitter.com"
    ) {
        let status_pos = segments.iter().position(|seg| *seg == "status" || *seg == "statuses");
        let tweet_id = status_pos
            .and_then(|idx| segments.get(idx + 1))
            .copied()
            .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
            .map(str::to_owned);

        let owner_username = status_pos.and_then(|idx| {
            if idx == 1 && !matches!(segments[0], "i" | "web" | "home") {
                Some(segments[0].to_owned())
            } else {
                None
            }
        });
        let owner_url = owner_username
            .as_ref()
            .map(|username| format!("https://x.com/{username}"));

        let (identity_key, canonical_url) = if let Some(ref id) = tweet_id {
            let url = match owner_username.as_deref() {
                Some(username) => format!("https://x.com/{username}/status/{id}"),
                None => format!("https://x.com/i/web/status/{id}"),
            };
            // Matches X bookmark sync (`platforms/x/importer.rs`), which keys on raw tweet ID.
            (id.clone(), url)
        } else {
            let mut canonical = parsed.clone();
            let _ = canonical.set_scheme("https");
            let _ = canonical.set_host(Some("x.com"));
            canonical.set_query(None);
            canonical.set_fragment(None);
            let url = canonical.to_string();
            (format!("url:{url}"), url)
        };

        return Ok(DetectedPlatformUrl {
            platform: "x",
            identity_key,
            external_id: tweet_id,
            canonical_url,
            owner_username,
            owner_url,
        });
    }

    if matches!(
        host.as_str(),
        "youtube.com"
            | "www.youtube.com"
            | "m.youtube.com"
            | "music.youtube.com"
            | "youtu.be"
            | "www.youtu.be"
    ) {
        let video_id = parsed
            .query_pairs()
            .find(|(key, _)| key == "v")
            .map(|(_, value)| value.into_owned())
            .filter(|id| is_valid_youtube_video_id(id))
            .or_else(|| {
                if matches!(host.as_str(), "youtu.be" | "www.youtu.be") {
                    segments
                        .first()
                        .copied()
                        .filter(|id| is_valid_youtube_video_id(id))
                        .map(str::to_owned)
                } else {
                    segments
                        .windows(2)
                        .find(|pair| matches!(pair[0], "shorts" | "embed" | "live" | "v"))
                        .map(|pair| pair[1])
                        .filter(|id| is_valid_youtube_video_id(id))
                        .map(str::to_owned)
                }
            });

        let (identity_key, canonical_url) = if let Some(ref id) = video_id {
            // Matches YouTube Takeout import (`platforms/youtube/model.rs`), which keys on video ID.
            (id.clone(), format!("https://www.youtube.com/watch?v={id}"))
        } else {
            let mut canonical = parsed.clone();
            let _ = canonical.set_scheme("https");
            if matches!(host.as_str(), "youtube.com" | "m.youtube.com") {
                let _ = canonical.set_host(Some("www.youtube.com"));
            }
            canonical.set_fragment(None);
            let url = canonical.to_string();
            (format!("url:{url}"), url)
        };

        return Ok(DetectedPlatformUrl {
            platform: "youtube",
            identity_key,
            external_id: video_id,
            canonical_url,
            owner_username: None,
            owner_url: None,
        });
    }

    if is_pinterest_host(&host) {
        let pin_id = extract_pinterest_pin_id(&segments);
        let (identity_key, canonical_url) = if let Some(ref id) = pin_id {
            // Matches Pinterest SAR import (`platforms/pinterest/model.rs`).
            (
                format!("pinterest:pin:{id}"),
                format!("https://www.pinterest.com/pin/{id}/"),
            )
        } else {
            let mut canonical = parsed.clone();
            let _ = canonical.set_scheme("https");
            canonical.set_query(None);
            canonical.set_fragment(None);
            let url = canonical.to_string();
            (format!("url:{url}"), url)
        };

        return Ok(DetectedPlatformUrl {
            platform: "pinterest",
            identity_key,
            external_id: pin_id,
            canonical_url,
            owner_username: None,
            owner_url: None,
        });
    }

    if matches!(
        host.as_str(),
        "tiktok.com"
            | "www.tiktok.com"
            | "m.tiktok.com"
            | "vm.tiktok.com"
            | "vt.tiktok.com"
            | "tiktokv.com"
            | "www.tiktokv.com"
    ) {
        let video_id = segments
            .windows(2)
            .find(|pair| matches!(pair[0], "video" | "photo" | "v"))
            .map(|pair| pair[1].trim_end_matches(".html"))
            .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
            .map(str::to_owned);
        let owner_username = segments
            .first()
            .copied()
            .and_then(|seg| seg.strip_prefix('@'))
            .filter(|handle| !handle.is_empty())
            .map(str::to_owned);
        let owner_url = owner_username
            .as_ref()
            .map(|username| format!("https://www.tiktok.com/@{username}"));

        let canonical_url = match (&video_id, &owner_username) {
            (Some(id), Some(username)) => {
                format!("https://www.tiktok.com/@{username}/video/{id}")
            }
            (Some(id), None) => format!("https://www.tiktok.com/video/{id}"),
            _ => {
                let mut canonical = parsed.clone();
                let _ = canonical.set_scheme("https");
                canonical.set_query(None);
                canonical.set_fragment(None);
                canonical.to_string()
            }
        };
        let identity_key = video_id
            .as_ref()
            .map(|id| format!("tiktok:{id}"))
            .unwrap_or_else(|| format!("url:{canonical_url}"));

        return Ok(DetectedPlatformUrl {
            platform: "tiktok",
            identity_key,
            external_id: video_id,
            canonical_url,
            owner_username,
            owner_url,
        });
    }

    Err(RepoError::BadRequest(
        "Unsupported platform URL. Supported links include Instagram, X, YouTube, Pinterest, and TikTok."
            .to_owned(),
    ))
}

fn is_instagram_host(host: &str) -> bool {
    matches!(
        host,
        "instagram.com" | "www.instagram.com" | "m.instagram.com" | "instagr.am" | "www.instagr.am"
    )
}

fn is_tiktok_host(host: &str) -> bool {
    matches!(
        host,
        "tiktok.com"
            | "www.tiktok.com"
            | "m.tiktok.com"
            | "vm.tiktok.com"
            | "vt.tiktok.com"
            | "tiktokv.com"
            | "www.tiktokv.com"
    )
}

fn is_allowed_redirect_host(platform: &str, host: &str) -> bool {
    match platform {
        "instagram" => is_instagram_host(host),
        "pinterest" => is_pinterest_host(host),
        "tiktok" => is_tiktok_host(host),
        _ => false,
    }
}

/// Returns the platform name and normalized HTTPS URL when `raw_url` is a known native-app
/// short redirect link (such as `vm.tiktok.com/...`, `tiktok.com/t/...`, `pin.it/...`,
/// `instagram.com/share/...`, or `instagr.am/...`) that lacks a canonical post/video ID.
fn detect_resolvable_short_url(raw_url: &str) -> Option<(&'static str, Url)> {
    let detected = detect_and_canonicalize_url(raw_url).ok()?;
    if detected.external_id.is_some() {
        return None;
    }

    let mut parsed = Url::parse(raw_url.trim()).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let first_segment = parsed
        .path_segments()
        .and_then(|mut iter| iter.find(|seg| !seg.is_empty()))
        .map(str::to_owned);

    let is_short = match detected.platform {
        "tiktok" => {
            matches!(
                host.as_str(),
                "vm.tiktok.com" | "vt.tiktok.com" | "tiktokv.com" | "www.tiktokv.com"
            ) || (matches!(host.as_str(), "tiktok.com" | "www.tiktok.com" | "m.tiktok.com")
                && first_segment.as_deref() == Some("t"))
        }
        "pinterest" => matches!(host.as_str(), "pin.it" | "www.pin.it"),
        "instagram" => {
            matches!(host.as_str(), "instagr.am" | "www.instagr.am")
                || first_segment.as_deref() == Some("share")
        }
        _ => false,
    };

    if !is_short {
        return None;
    }

    let _ = parsed.set_scheme("https");
    Some((detected.platform, parsed))
}

/// Best-effort, SSRF-safe redirect expansion for known native mobile share short-links
/// (`vm.tiktok.com`, `vt.tiktok.com`, `tiktok.com/t/...`, `pin.it`, `instagram.com/share/...`).
///
/// Follows redirects manually with `Policy::none()`, validating on every hop that the target
/// remains `https://` and stays within the same platform's trusted host allowlist. Stops as
/// soon as a canonical `external_id` is discovered, and falls back to `raw_url` on any error.
pub async fn resolve_short_share_url(raw_url: &str) -> String {
    let Some((platform, start_url)) = detect_resolvable_short_url(raw_url) else {
        return raw_url.to_owned();
    };

    resolve_short_url_hops(
        start_url,
        |url| {
            url.scheme() == "https"
                && url.username().is_empty()
                && url.password().is_none()
                && url
                    .host_str()
                    .map(|host| is_allowed_redirect_host(platform, &host.to_ascii_lowercase()))
                    .unwrap_or(false)
        },
        platform,
    )
    .await
    .unwrap_or_else(|| raw_url.to_owned())
}

async fn resolve_short_url_hops<F>(
    mut current: Url,
    is_allowed_url: F,
    expected_platform: &str,
) -> Option<String>
where
    F: Fn(&Url) -> bool,
{
    if !is_allowed_url(&current) {
        return None;
    }

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(SHORT_URL_RESOLVE_TIMEOUT)
        .user_agent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
        .build()
        .ok()?;

    for _ in 0..MAX_SHORT_URL_REDIRECT_HOPS {
        let response = client.get(current.clone()).send().await.ok()?;
        if !response.status().is_redirection() {
            break;
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|val| val.to_str().ok())
            .map(str::trim)
            .filter(|val| !val.is_empty())?;
        let next = current.join(location).ok()?;

        if !is_allowed_url(&next) {
            tracing::warn!(
                platform = expected_platform,
                "Blocked redirect hop outside trusted platform host allowlist"
            );
            return None;
        }

        if let Ok(detected) = detect_and_canonicalize_url(next.as_str())
            && detected.platform == expected_platform
            && detected.external_id.is_some()
        {
            return Some(next.to_string());
        }

        current = next;
    }

    if let Ok(detected) = detect_and_canonicalize_url(current.as_str())
        && detected.platform == expected_platform
        && detected.external_id.is_some()
    {
        return Some(current.to_string());
    }

    None
}

fn clean_optional_text(
    raw: Option<String>,
    max_chars: usize,
    field_name: &str,
) -> Result<Option<String>, RepoError> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > max_chars {
        return Err(RepoError::BadRequest(format!(
            "{field_name} must be {max_chars} characters or fewer."
        )));
    }
    Ok(Some(trimmed.to_owned()))
}

/// Resolves the target platform account for a manual quick-save after detecting the URL's
/// platform.
async fn resolve_manual_save_target_account(
    pool: &PgPool,
    user_id: i64,
    detected_platform: &str,
    account_id: Option<Uuid>,
    account_slot: Option<&str>,
) -> Result<ResolvedPlatformAccount, RepoError> {
    if let Some(id) = account_id {
        let resolved = resolve_account_by_id(pool, user_id, id).await?;
        if resolved.platform != detected_platform {
            return Err(RepoError::BadRequest(format!(
                "Platform account belongs to '{}', not '{detected_platform}'.",
                resolved.platform
            )));
        }
        return Ok(resolved);
    }

    let slot = parse_account_slot(account_slot)?;
    if slot == SLOT_ALT {
        sqlx::query_as::<_, ResolvedPlatformAccount>(
            r#"
            SELECT id, platform, slot, label
            FROM platform_accounts
            WHERE user_id = $1 AND platform = $2 AND slot = $3
            "#,
        )
        .bind(user_id)
        .bind(detected_platform)
        .bind(SLOT_ALT)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| {
            RepoError::NotFound(format!(
                "No Alt account exists for '{detected_platform}' yet. Create an Alt account first."
            ))
        })
    } else {
        ensure_main_account(pool, user_id, detected_platform).await
    }
}

/// Inserts or idempotently updates a manually shared item for `user_id` inside the resolved
/// platform account, optionally assigning it to an existing collection in that same account.
pub async fn create_manual_saved_item(
    pool: &PgPool,
    user_id: i64,
    params: CreateManualSavedItemParams,
) -> Result<CreateManualSavedItemResult, RepoError> {
    let detected = detect_and_canonicalize_url(&params.url)?;
    let caption = clean_optional_text(params.caption, MAX_MANUAL_CAPTION_CHARS, "caption")?;
    let title = clean_optional_text(params.title, MAX_MANUAL_TITLE_CHARS, "title")?;

    let target_collection_id: Option<Uuid> = match params.collection_id.as_deref().map(str::trim) {
        None | Some("") | Some(OTHER_COLLECTION_ID) => None,
        Some(raw) => Some(Uuid::parse_str(raw).map_err(|_| {
            RepoError::BadRequest("collection_id must be a valid UUID or 'other'.".to_owned())
        })?),
    };

    let account = resolve_manual_save_target_account(
        pool,
        user_id,
        detected.platform,
        params.account_id,
        params.account_slot.as_deref(),
    )
    .await?;

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(detected.platform, user_id, account.id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    if let Some(collection_id) = target_collection_id {
        let collection_owner: Option<(String, Uuid)> = sqlx::query_as(
            "SELECT platform, platform_account_id FROM collections WHERE id = $1 AND user_id = $2",
        )
        .bind(collection_id)
        .bind(user_id)
        .fetch_optional(&mut *transaction)
        .await?;

        match collection_owner {
            None => {
                return Err(RepoError::NotFound("Collection not found.".to_owned()));
            }
            Some((found_platform, _)) if found_platform != detected.platform => {
                return Err(RepoError::BadRequest(format!(
                    "Collection belongs to '{found_platform}', not '{}'.",
                    detected.platform
                )));
            }
            Some((_, found_account_id)) if found_account_id != account.id => {
                return Err(RepoError::BadRequest(
                    "Collection belongs to a different account.".to_owned(),
                ));
            }
            Some(_) => {}
        }
    }

    let raw_data = if detected.platform == "youtube"
        && let Some(ref video_id) = detected.external_id
    {
        let thumbnail = format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg");
        json!({
            "source": "manual_share",
            "video_id": video_id,
            "embed_url": format!("https://www.youtube.com/embed/{video_id}"),
            "media": [{
                "media_key": video_id,
                "type": "video",
                "url": null,
                "preview_image_url": thumbnail,
                "alt_text": null
            }]
        })
    } else {
        json!({
            "source": "manual_share",
            "submitted_url": params.url.trim(),
        })
    };

    let candidate_id = Uuid::new_v4();
    let (item_id, created): (Uuid, bool) = sqlx::query_as(
        r#"
        INSERT INTO saved_items (
            id, user_id, platform, platform_account_id, identity_key, external_id,
            url, canonical_url, caption, title, hashtags,
            owner_name, owner_username, owner_url, saved_at, raw_data
        )
        VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, '{}'::text[],
            NULL, $11, $12, NOW(), $13
        )
        ON CONFLICT (user_id, platform_account_id, identity_key) DO UPDATE SET
            caption = COALESCE(EXCLUDED.caption, saved_items.caption),
            title = COALESCE(EXCLUDED.title, saved_items.title),
            updated_at = NOW()
        RETURNING id, (xmax = 0) AS inserted
        "#,
    )
    .bind(candidate_id)
    .bind(user_id)
    .bind(detected.platform)
    .bind(account.id)
    .bind(&detected.identity_key)
    .bind(&detected.external_id)
    .bind(&detected.canonical_url)
    .bind(&detected.canonical_url)
    .bind(&caption)
    .bind(&title)
    .bind(&detected.owner_username)
    .bind(&detected.owner_url)
    .bind(&raw_data)
    .fetch_one(&mut *transaction)
    .await?;

    if let Some(collection_id) = target_collection_id {
        sqlx::query(
            r#"
            INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
            VALUES ($1, $2, 'manual')
            ON CONFLICT (saved_item_id, collection_id) DO NOTHING
            "#,
        )
        .bind(item_id)
        .bind(collection_id)
        .execute(&mut *transaction)
        .await?;
    }

    transaction.commit().await?;

    let hydrated = fetch_saved_items_by_ids(pool, user_id, &[item_id]).await?;
    let item = hydrated.into_iter().next().ok_or_else(|| {
        RepoError::NotFound("Saved item could not be reloaded after creation.".to_owned())
    })?;

    tracing::info!(
        user_id,
        platform = detected.platform,
        account_id = %account.id,
        %item_id,
        created,
        collection_id = ?target_collection_id,
        "Saved manual item"
    );

    Ok(CreateManualSavedItemResult { item, created })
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

    #[test]
    fn detects_and_canonicalizes_instagram_urls() {
        let post = detect_and_canonicalize_url(
            "https://instagram.com/p/C9abc123XYZ/?igsh=tracking123#frag",
        )
        .ok()
        .expect("should parse Instagram post");
        assert_eq!(post.platform, "instagram");
        assert_eq!(post.identity_key, "instagram:C9abc123XYZ");
        assert_eq!(post.external_id.as_deref(), Some("C9abc123XYZ"));
        assert_eq!(
            post.canonical_url,
            "https://www.instagram.com/p/C9abc123XYZ/"
        );

        let reel =
            detect_and_canonicalize_url("http://m.instagram.com/reels/D1reelID/?utm_source=ig")
                .ok()
                .expect("should parse Instagram reel");
        assert_eq!(reel.platform, "instagram");
        assert_eq!(reel.identity_key, "instagram:D1reelID");
        assert_eq!(reel.canonical_url, "https://www.instagram.com/reels/D1reelID/");
    }

    #[test]
    fn detects_and_canonicalizes_x_urls() {
        let tweet = detect_and_canonicalize_url(
            "https://twitter.com/rustlang/status/1890123456789012345?s=20&t=abc",
        )
        .ok()
        .expect("should parse twitter status URL");
        assert_eq!(tweet.platform, "x");
        assert_eq!(tweet.identity_key, "1890123456789012345");
        assert_eq!(tweet.external_id.as_deref(), Some("1890123456789012345"));
        assert_eq!(
            tweet.canonical_url,
            "https://x.com/rustlang/status/1890123456789012345"
        );
        assert_eq!(tweet.owner_username.as_deref(), Some("rustlang"));
        assert_eq!(tweet.owner_url.as_deref(), Some("https://x.com/rustlang"));

        let web_status =
            detect_and_canonicalize_url("https://mobile.x.com/i/web/status/999888777")
                .ok()
                .expect("should parse /i/web/status URL");
        assert_eq!(web_status.identity_key, "999888777");
        assert_eq!(web_status.owner_username, None);
        assert_eq!(
            web_status.canonical_url,
            "https://x.com/i/web/status/999888777"
        );
    }

    #[test]
    fn detects_and_canonicalizes_youtube_urls() {
        let watch = detect_and_canonicalize_url(
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=abc",
        )
        .ok()
        .expect("should parse YouTube watch URL");
        assert_eq!(watch.platform, "youtube");
        assert_eq!(watch.identity_key, "dQw4w9WgXcQ");
        assert_eq!(watch.external_id.as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(
            watch.canonical_url,
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        );

        let short = detect_and_canonicalize_url("https://youtu.be/dQw4w9WgXcQ?si=xyz")
            .ok()
            .expect("should parse youtu.be short URL");
        assert_eq!(short.identity_key, "dQw4w9WgXcQ");
        assert_eq!(
            short.canonical_url,
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        );

        let shorts = detect_and_canonicalize_url("https://www.youtube.com/shorts/abcDEF12345")
            .ok()
            .expect("should parse YouTube Shorts URL");
        assert_eq!(shorts.identity_key, "abcDEF12345");
    }

    #[test]
    fn detects_and_canonicalizes_pinterest_and_tiktok_urls() {
        let pin = detect_and_canonicalize_url(
            "https://www.pinterest.co.uk/pin/123456789012/?invite_code=x",
        )
        .ok()
        .expect("should parse regional Pinterest pin URL");
        assert_eq!(pin.platform, "pinterest");
        assert_eq!(pin.identity_key, "pinterest:pin:123456789012");
        assert_eq!(
            pin.canonical_url,
            "https://www.pinterest.com/pin/123456789012/"
        );

        let pin_short = detect_and_canonicalize_url("https://pin.it/5abcXYZ")
            .ok()
            .expect("should parse pin.it short URL");
        assert_eq!(pin_short.platform, "pinterest");
        assert_eq!(pin_short.identity_key, "url:https://pin.it/5abcXYZ");

        let tiktok = detect_and_canonicalize_url(
            "https://www.tiktok.com/@designstudio/video/7321987654321098765?is_from_webapp=1",
        )
        .ok()
        .expect("should parse TikTok video URL");
        assert_eq!(tiktok.platform, "tiktok");
        assert_eq!(tiktok.identity_key, "tiktok:7321987654321098765");
        assert_eq!(tiktok.owner_username.as_deref(), Some("designstudio"));
        assert_eq!(
            tiktok.canonical_url,
            "https://www.tiktok.com/@designstudio/video/7321987654321098765"
        );

        let tiktok_export = detect_and_canonicalize_url(
            "https://www.tiktokv.com/share/video/7709277667589164310/",
        )
        .ok()
        .expect("should parse TikTok export share URL");
        assert_eq!(tiktok_export.platform, "tiktok");
        assert_eq!(tiktok_export.identity_key, "tiktok:7709277667589164310");
        assert_eq!(
            tiktok_export.canonical_url,
            "https://www.tiktok.com/video/7709277667589164310"
        );
    }

    #[test]
    fn rejects_invalid_and_unsupported_urls() {
        assert!(detect_and_canonicalize_url("").is_err());
        assert!(detect_and_canonicalize_url("not-a-url").is_err());
        assert!(detect_and_canonicalize_url("javascript:alert(1)").is_err());
        assert!(detect_and_canonicalize_url("ftp://instagram.com/p/abc").is_err());
        assert!(detect_and_canonicalize_url("https://user:pass@x.com/a/status/1").is_err());
        assert!(detect_and_canonicalize_url("https://example.com/post/1").is_err());
        assert!(detect_and_canonicalize_url("https://evil-pinterest.com/pin/1").is_err());
    }

    #[test]
    fn identifies_only_short_redirect_urls_lacking_external_id() {
        assert_eq!(
            detect_resolvable_short_url("https://vm.tiktok.com/ZM8abc123/").map(|(p, _)| p),
            Some("tiktok")
        );
        assert_eq!(
            detect_resolvable_short_url("https://www.tiktok.com/t/ZP8abc123/").map(|(p, _)| p),
            Some("tiktok")
        );
        assert_eq!(
            detect_resolvable_short_url("https://pin.it/5AbCdEf").map(|(p, _)| p),
            Some("pinterest")
        );
        assert_eq!(
            detect_resolvable_short_url("https://www.instagram.com/share/reel/BAxyz123/")
                .map(|(p, _)| p),
            Some("instagram")
        );
        assert_eq!(
            detect_resolvable_short_url("https://instagr.am/short/123").map(|(p, _)| p),
            Some("instagram")
        );

        // Already-canonical URLs with an external ID skip redirect resolution.
        assert!(
            detect_resolvable_short_url(
                "https://www.tiktok.com/@user/video/7106594312292453675"
            )
            .is_none()
        );
        assert!(detect_resolvable_short_url("https://www.instagram.com/reel/ABC123/").is_none());
        assert!(detect_resolvable_short_url("https://www.pinterest.com/pin/123456789/").is_none());
        assert!(detect_resolvable_short_url("https://youtu.be/dQw4w9WgXcQ").is_none());
    }

    #[tokio::test]
    async fn resolves_short_redirects_and_blocks_untrusted_hops() {
        use axum::{
            Router,
            http::{StatusCode, header},
            routing::get,
        };

        let mock_app = Router::new()
            .route(
                "/hop1",
                get(|| async { (StatusCode::FOUND, [(header::LOCATION, "/hop2")]) }),
            )
            .route(
                "/hop2",
                get(|| async {
                    (
                        StatusCode::MOVED_PERMANENTLY,
                        [(
                            header::LOCATION,
                            "https://www.tiktok.com/@creator/video/7106594312292453675?is_from_webapp=1",
                        )],
                    )
                }),
            )
            .route(
                "/ssrf",
                get(|| async {
                    (
                        StatusCode::FOUND,
                        [(header::LOCATION, "http://169.254.169.254/latest/meta-data/")],
                    )
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock redirect server");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let allow_mock_or_tiktok = move |url: &Url| {
            let is_mock = url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1")
                && url.port() == Some(addr.port());
            let is_tiktok = url.scheme() == "https"
                && url
                    .host_str()
                    .map(|h| is_tiktok_host(&h.to_ascii_lowercase()))
                    .unwrap_or(false);
            is_mock || is_tiktok
        };

        let resolved = resolve_short_url_hops(
            Url::parse(&format!("http://{addr}/hop1")).unwrap(),
            allow_mock_or_tiktok,
            "tiktok",
        )
        .await;
        assert_eq!(
            resolved.as_deref(),
            Some("https://www.tiktok.com/@creator/video/7106594312292453675?is_from_webapp=1")
        );

        // Redirects pointing to untrusted/internal hosts must be blocked.
        let blocked = resolve_short_url_hops(
            Url::parse(&format!("http://{addr}/ssrf")).unwrap(),
            allow_mock_or_tiktok,
            "tiktok",
        )
        .await;
        assert!(blocked.is_none());

        server.abort();
    }
}
