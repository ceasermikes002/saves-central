//! PostgreSQL queries and transactional mutations for platform-scoped collections.

use crate::{
    platforms::instagram::collections::{
        CollectionNameError, ItemCursor, decode_cursor, encode_cursor, escape_like_pattern,
        validate_collection_name,
    },
    repositories::platform_accounts::account_collections_lock_key,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::collections::HashSet;
use uuid::Uuid;

/// Validates and normalizes a platform identifier for collection/item queries.
pub fn parse_platform(raw: Option<&str>) -> Result<&'static str, RepoError> {
    match raw.map(str::trim) {
        None | Some("") | Some("instagram") => Ok("instagram"),
        Some("x") => Ok("x"),
        Some("youtube") => Ok("youtube"),
        Some("pinterest") => Ok("pinterest"),
        Some("tiktok") => Ok("tiktok"),
        Some(other) => Err(RepoError::BadRequest(format!(
            "Unsupported platform '{other}'; expected 'instagram', 'x', 'youtube', 'pinterest', or 'tiktok'"
        ))),
    }
}

/// Builds a per-user, per-platform advisory lock key shared between collection mutations and
/// platform importers so concurrent writes never race on collection names or memberships.
#[allow(dead_code)]
pub fn platform_collections_lock_key(platform: &str, user_id: i64) -> String {
    format!("saves_central:{platform}_collections:{user_id}")
}

/// Builds a per-user advisory lock key serializing manual collection creation across all
/// platforms so concurrent `POST /api/v1/collections` calls cannot race past the Free tier cap.
pub fn user_manual_collections_quota_lock_key(user_id: i64) -> String {
    format!("saves_central:manual_collections_quota:{user_id}")
}

/// Acquires the per-user transaction-scoped advisory lock that serializes manual collection
/// quota checks and inserts. Always acquire this BEFORE `account_collections_lock_key` to keep
/// lock ordering strictly acyclic and deadlock-free.
pub async fn acquire_manual_collection_quota_lock(
    conn: &mut sqlx::PgConnection,
    user_id: i64,
) -> Result<(), RepoError> {
    let lock_key = user_manual_collections_quota_lock_key(user_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(conn)
        .await?;
    Ok(())
}

/// Synthetic ID representing unassigned Instagram posts with zero collection memberships.
pub const OTHER_COLLECTION_ID: &str = "other";

/// Maximum number of unassigned items allowed in a single bulk-move request.
pub const MAX_BULK_MOVE_ITEMS: usize = 500;

/// Collection metadata and item counts broken down by import vs. manual provenance.
#[derive(sqlx::FromRow, Serialize)]
pub struct CollectionSummary {
    pub id: String,
    pub platform_account_id: Uuid,
    pub name: String,
    pub source_name: String,
    pub source: String,
    pub collection_type: Option<String>,
    pub privacy: Option<String>,
    pub item_count: i64,
    pub imported_item_count: i64,
    pub manual_item_count: i64,
}

/// Collection metadata returned alongside a page of saved posts.
#[derive(sqlx::FromRow, Serialize)]
pub struct CollectionDetails {
    pub id: String,
    pub name: String,
    pub source_name: String,
    pub source: String,
    pub collection_type: Option<String>,
    pub privacy: Option<String>,
    pub updated_at_source: Option<DateTime<Utc>>,
    pub imported_item_count: i64,
    pub manual_item_count: i64,
}

/// Saved-post metadata returned by the collection browsing API.
#[derive(sqlx::FromRow, Serialize)]
pub struct SavedPostResponse {
    pub id: Uuid,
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
    pub membership_source: Option<String>,
    pub raw_data: Value,
}

/// Pagination and keyset cursor metadata for a collection page.
#[derive(Serialize)]
pub struct PageInfo {
    pub page: i64,
    pub per_page: i64,
    pub total_items: i64,
    pub total_pages: i64,
    pub next_cursor: Option<String>,
    pub has_more: bool,
}

/// Collection details, saved posts, and pagination information.
#[derive(Serialize)]
pub struct CollectionItemsResponse {
    pub collection: CollectionDetails,
    pub items: Vec<SavedPostResponse>,
    pub pagination: PageInfo,
}

/// Parameters for browsing or filtering items in a collection.
pub struct CollectionItemsParams {
    pub page: Option<i64>,
    pub per_page: Option<i64>,
    pub cursor: Option<String>,
    pub source: Option<String>,
    pub query: Option<String>,
}

/// Outcome of deleting a manual collection.
#[derive(Serialize)]
pub struct DeleteCollectionResult {
    pub deleted_collection_id: Uuid,
    pub returned_to_other_count: i64,
}

/// Outcome of moving one or more unassigned items into a collection.
#[derive(Serialize)]
pub struct MoveItemsResult {
    pub collection_id: Uuid,
    pub moved_count: usize,
    pub moved_item_ids: Vec<Uuid>,
}

/// Outcome of undoing a manual collection assignment.
#[derive(Serialize)]
pub struct UndoItemMoveResult {
    pub collection_id: Uuid,
    pub item_id: Uuid,
    pub undone: bool,
}

/// Outcome of reassigning a manually-moved item to a different collection.
#[derive(Serialize)]
pub struct ReassignItemResult {
    pub item_id: Uuid,
    pub from_collection_id: Uuid,
    pub to_collection_id: Uuid,
}

/// Structured errors returned by collection repository operations.
pub enum RepoError {
    BadRequest(String),
    Forbidden(String),
    NotFound(String),
    Conflict {
        message: String,
        conflicting_collection: Option<String>,
    },
    Database(sqlx::Error),
}

impl From<sqlx::Error> for RepoError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<CollectionNameError> for RepoError {
    fn from(error: CollectionNameError) -> Self {
        match error {
            CollectionNameError::Empty => {
                Self::BadRequest("Collection name must not be empty".to_owned())
            }
            CollectionNameError::TooLong { max } => {
                Self::BadRequest(format!("Collection name must be at most {max} characters"))
            }
            CollectionNameError::ContainsEmoji => {
                Self::BadRequest("Collection name must not contain emojis".to_owned())
            }
            CollectionNameError::Reserved => {
                Self::BadRequest("Collection name is reserved".to_owned())
            }
            CollectionNameError::SimilarToExisting { existing_name } => Self::Conflict {
                message: format!(
                    "Collection name is too similar to existing collection '{existing_name}'"
                ),
                conflicting_collection: Some(existing_name),
            },
        }
    }
}

/// Lists collections for `(platform, account_id)` with total, imported, and manual item counts.
///
/// The synthetic `"Other"` collection is included only when at least one unassigned post exists
/// in `account_id`.
pub async fn list_collections(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
) -> Result<Vec<CollectionSummary>, RepoError> {
    let mut rows = sqlx::query_as::<_, CollectionSummary>(
        r#"
        SELECT c.id::text AS id,
               c.platform_account_id,
               c.name,
               c.source_name,
               c.source,
               c.type AS collection_type,
               c.privacy,
               COUNT(sic.saved_item_id) AS item_count,
               COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'import') AS imported_item_count,
               COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'manual') AS manual_item_count
        FROM collections c
        LEFT JOIN saved_item_collections sic ON sic.collection_id = c.id
        WHERE c.user_id = $1
          AND c.platform = $2
          AND c.platform_account_id = $3
        GROUP BY c.id
        ORDER BY c.name
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_all(pool)
    .await?;

    let other_item_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items si
        WHERE si.user_id = $1
          AND si.platform = $2
          AND si.platform_account_id = $3
          AND NOT EXISTS (
              SELECT 1
              FROM saved_item_collections sic
              WHERE sic.saved_item_id = si.id
          )
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_one(pool)
    .await?;

    if other_item_count > 0 {
        rows.push(CollectionSummary {
            id: OTHER_COLLECTION_ID.to_owned(),
            platform_account_id: account_id,
            name: "Other".to_owned(),
            source_name: "Other".to_owned(),
            source: "virtual".to_owned(),
            collection_type: None,
            privacy: None,
            item_count: other_item_count,
            imported_item_count: 0,
            manual_item_count: 0,
        });
    }

    Ok(rows)
}

/// Fetches a page (offset or keyset cursor) of saved posts in a collection or `"other"` scoped
/// strictly to `account_id`.
pub async fn get_collection_items(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    id: &str,
    params: CollectionItemsParams,
) -> Result<CollectionItemsResponse, RepoError> {
    let page = params.page.unwrap_or(1);
    let per_page = params.per_page.unwrap_or(20);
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

    let is_other = id == OTHER_COLLECTION_ID;
    let source_filter: Option<String> = match params.source.as_deref().map(str::trim) {
        Some("") | None => None,
        Some("import") if !is_other => Some("import".to_owned()),
        Some("manual") if !is_other => Some("manual".to_owned()),
        Some(_) if is_other => {
            return Err(RepoError::BadRequest(
                "source filter is not supported for 'other'".to_owned(),
            ));
        }
        Some(_) => {
            return Err(RepoError::BadRequest(
                "source filter must be 'import' or 'manual'".to_owned(),
            ));
        }
    };

    let search_pattern: Option<String> = params
        .query
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{}%", escape_like_pattern(value)));

    let has_cursor = cursor.is_some();
    let cursor_has_ts = cursor.as_ref().is_some_and(|c| c.saved_at.is_some());
    let cursor_ts = cursor.as_ref().and_then(|c| c.saved_at);
    let cursor_id = cursor.as_ref().map(|c| c.id);
    let fetch_limit = if has_cursor { per_page + 1 } else { per_page };
    let fetch_offset = if has_cursor { 0 } else { offset };

    let (collection, total_items, mut rows) = if is_other {
        let collection = CollectionDetails {
            id: OTHER_COLLECTION_ID.to_owned(),
            name: "Other".to_owned(),
            source_name: "Other".to_owned(),
            source: "virtual".to_owned(),
            collection_type: None,
            privacy: None,
            updated_at_source: None,
            imported_item_count: 0,
            manual_item_count: 0,
        };

        let total_items: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)
            FROM saved_items si
            WHERE si.user_id = $1
              AND si.platform = $2
              AND si.platform_account_id = $3
              AND NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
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
              )
            "#,
        )
        .bind(user_id)
        .bind(platform)
        .bind(account_id)
        .bind(&search_pattern)
        .fetch_one(pool)
        .await?;

        let rows = sqlx::query_as::<_, SavedPostResponse>(
            r#"
            SELECT si.id, si.external_id, si.url, si.canonical_url, si.caption, si.title, si.hashtags,
                   si.owner_name, si.owner_username, si.owner_url, si.saved_at,
                   NULL::text AS membership_source, si.raw_data
            FROM saved_items si
            WHERE si.user_id = $1
              AND si.platform = $2
              AND si.platform_account_id = $3
              AND NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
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
              )
              AND (
                  NOT $5
                  OR ($6 AND (
                      si.saved_at < $7
                      OR (si.saved_at = $7 AND si.id > $8)
                      OR si.saved_at IS NULL
                  ))
                  OR (NOT $6 AND si.saved_at IS NULL AND si.id > $8)
              )
            ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
            LIMIT $9 OFFSET $10
            "#,
        )
        .bind(user_id)
        .bind(platform)
        .bind(account_id)
        .bind(&search_pattern)
        .bind(has_cursor)
        .bind(cursor_has_ts)
        .bind(cursor_ts)
        .bind(cursor_id)
        .bind(fetch_limit)
        .bind(fetch_offset)
        .fetch_all(pool)
        .await?;

        (collection, total_items, rows)
    } else {
        let collection_id = Uuid::parse_str(id).map_err(|_| {
            RepoError::BadRequest("Collection ID must be a UUID or 'other'".to_owned())
        })?;

        let collection = sqlx::query_as::<_, CollectionDetails>(
            r#"
            SELECT c.id::text AS id,
                   c.name,
                   c.source_name,
                   c.source,
                   c.type AS collection_type,
                   c.privacy,
                   c.updated_at_source,
                   COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'import') AS imported_item_count,
                   COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'manual') AS manual_item_count
            FROM collections c
            LEFT JOIN saved_item_collections sic ON sic.collection_id = c.id
            WHERE c.id = $1
              AND c.user_id = $2
              AND c.platform = $3
              AND c.platform_account_id = $4
            GROUP BY c.id
            "#,
        )
        .bind(collection_id)
        .bind(user_id)
        .bind(platform)
        .bind(account_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| RepoError::NotFound("Collection not found".to_owned()))?;

        let total_items: i64 = sqlx::query_scalar(
            r#"
            SELECT COUNT(*)
            FROM saved_items si
            INNER JOIN saved_item_collections sic
                ON sic.saved_item_id = si.id AND sic.collection_id = $1
            WHERE si.user_id = $2
              AND si.platform = $3
              AND si.platform_account_id = $4
              AND ($5::text IS NULL OR sic.source = $5)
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
              )
            "#,
        )
        .bind(collection_id)
        .bind(user_id)
        .bind(platform)
        .bind(account_id)
        .bind(&source_filter)
        .bind(&search_pattern)
        .fetch_one(pool)
        .await?;

        let rows = sqlx::query_as::<_, SavedPostResponse>(
            r#"
            SELECT si.id, si.external_id, si.url, si.canonical_url, si.caption, si.title, si.hashtags,
                   si.owner_name, si.owner_username, si.owner_url, si.saved_at,
                   sic.source AS membership_source, si.raw_data
            FROM saved_items si
            INNER JOIN saved_item_collections sic
                ON sic.saved_item_id = si.id AND sic.collection_id = $1
            WHERE si.user_id = $2
              AND si.platform = $3
              AND si.platform_account_id = $4
              AND ($5::text IS NULL OR sic.source = $5)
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
              )
              AND (
                  NOT $7
                  OR ($8 AND (
                      si.saved_at < $9
                      OR (si.saved_at = $9 AND si.id > $10)
                      OR si.saved_at IS NULL
                  ))
                  OR (NOT $8 AND si.saved_at IS NULL AND si.id > $10)
              )
            ORDER BY si.saved_at DESC NULLS LAST, si.id ASC
            LIMIT $11 OFFSET $12
            "#,
        )
        .bind(collection_id)
        .bind(user_id)
        .bind(platform)
        .bind(account_id)
        .bind(&source_filter)
        .bind(&search_pattern)
        .bind(has_cursor)
        .bind(cursor_has_ts)
        .bind(cursor_ts)
        .bind(cursor_id)
        .bind(fetch_limit)
        .bind(fetch_offset)
        .fetch_all(pool)
        .await?;

        (collection, total_items, rows)
    };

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

    let total_pages = total_items / per_page + i64::from(total_items % per_page != 0);
    Ok(CollectionItemsResponse {
        collection,
        items: rows,
        pagination: PageInfo {
            page,
            per_page,
            total_items,
            total_pages,
            next_cursor,
            has_more,
        },
    })
}

/// Creates a new manual collection for `(platform, account_id)` inside an active transaction
/// after enforcing emoji and near-duplicate checks strictly within `account_id`.
pub async fn create_manual_collection_in_tx(
    conn: &mut sqlx::PgConnection,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    raw_name: &str,
) -> Result<CollectionSummary, RepoError> {
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *conn)
        .await?;

    let existing_names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM collections WHERE user_id = $1 AND platform = $2 AND platform_account_id = $3 ORDER BY name",
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_all(&mut *conn)
    .await?;

    let clean_name = validate_collection_name(raw_name, &existing_names)?;
    let id = Uuid::new_v4();

    sqlx::query(
        r#"
        INSERT INTO collections (id, user_id, platform, platform_account_id, name, source, source_name, raw_data)
        VALUES ($1, $2, $3, $4, $5, 'manual', $5, $6)
        "#,
    )
    .bind(id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(&clean_name)
    .bind(json!({}))
    .execute(&mut *conn)
    .await?;

    tracing::info!(
        user_id,
        platform,
        %account_id,
        collection_id = %id,
        name = %clean_name,
        "Created manual collection"
    );

    Ok(CollectionSummary {
        id: id.to_string(),
        platform_account_id: account_id,
        name: clean_name.clone(),
        source_name: clean_name,
        source: "manual".to_owned(),
        collection_type: None,
        privacy: None,
        item_count: 0,
        imported_item_count: 0,
        manual_item_count: 0,
    })
}

/// Renames a manual collection within `account_id`. Imported collections and `"other"` cannot be renamed.
pub async fn rename_manual_collection(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    id: &str,
    raw_name: &str,
) -> Result<CollectionSummary, RepoError> {
    if id == OTHER_COLLECTION_ID {
        return Err(RepoError::Forbidden(
            "The 'Other' collection cannot be renamed".to_owned(),
        ));
    }
    let collection_id = Uuid::parse_str(id)
        .map_err(|_| RepoError::BadRequest("Collection ID must be a UUID".to_owned()))?;

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let source: Option<String> = sqlx::query_scalar(
        "SELECT source FROM collections WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4",
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_optional(&mut *transaction)
    .await?;

    let source = source.ok_or_else(|| RepoError::NotFound("Collection not found".to_owned()))?;
    if source != "manual" {
        return Err(RepoError::Forbidden(
            "Imported collections cannot be renamed".to_owned(),
        ));
    }

    let other_names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM collections WHERE user_id = $1 AND platform = $2 AND platform_account_id = $3 AND id <> $4 ORDER BY name",
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(collection_id)
    .fetch_all(&mut *transaction)
    .await?;

    let clean_name = validate_collection_name(raw_name, &other_names)?;

    sqlx::query(
        r#"
        UPDATE collections
        SET name = $5,
            source_name = $5,
            updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4
        "#,
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(&clean_name)
    .execute(&mut *transaction)
    .await?;

    let summary = sqlx::query_as::<_, CollectionSummary>(
        r#"
        SELECT c.id::text AS id,
               c.platform_account_id,
               c.name,
               c.source_name,
               c.source,
               c.type AS collection_type,
               c.privacy,
               COUNT(sic.saved_item_id) AS item_count,
               COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'import') AS imported_item_count,
               COUNT(sic.saved_item_id) FILTER (WHERE sic.source = 'manual') AS manual_item_count
        FROM collections c
        LEFT JOIN saved_item_collections sic ON sic.collection_id = c.id
        WHERE c.id = $1
          AND c.user_id = $2
          AND c.platform = $3
          AND c.platform_account_id = $4
        GROUP BY c.id
        "#,
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_one(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(user_id, platform, %account_id, %collection_id, name = %clean_name, "Renamed manual collection");
    Ok(summary)
}

/// Deletes a manual collection within `account_id`, cascading its memberships so orphaned posts
/// return to `"Other"`.
pub async fn delete_manual_collection(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    id: &str,
) -> Result<DeleteCollectionResult, RepoError> {
    if id == OTHER_COLLECTION_ID {
        return Err(RepoError::Forbidden(
            "The 'Other' collection cannot be deleted".to_owned(),
        ));
    }
    let collection_id = Uuid::parse_str(id)
        .map_err(|_| RepoError::BadRequest("Collection ID must be a UUID".to_owned()))?;

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let source: Option<String> = sqlx::query_scalar(
        "SELECT source FROM collections WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4",
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_optional(&mut *transaction)
    .await?;

    let source = source.ok_or_else(|| RepoError::NotFound("Collection not found".to_owned()))?;
    if source != "manual" {
        return Err(RepoError::Forbidden(
            "Imported collections cannot be deleted".to_owned(),
        ));
    }

    let returned_to_other_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_item_collections sic
        WHERE sic.collection_id = $1
          AND NOT EXISTS (
              SELECT 1
              FROM saved_item_collections other_sic
              WHERE other_sic.saved_item_id = sic.saved_item_id
                AND other_sic.collection_id <> $1
          )
        "#,
    )
    .bind(collection_id)
    .fetch_one(&mut *transaction)
    .await?;

    sqlx::query(
        "DELETE FROM collections WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4",
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(
        user_id,
        platform,
        %account_id,
        %collection_id,
        returned_to_other_count,
        "Deleted manual collection"
    );
    Ok(DeleteCollectionResult {
        deleted_collection_id: collection_id,
        returned_to_other_count,
    })
}

/// Moves one or more unassigned (`"Other"`) posts into `target_id` atomically, strictly requiring
/// both the target collection and every item to belong to `account_id`.
pub async fn move_unassigned_items(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    target_id_str: &str,
    item_ids: Vec<Uuid>,
) -> Result<MoveItemsResult, RepoError> {
    if target_id_str == OTHER_COLLECTION_ID {
        return Err(RepoError::BadRequest(
            "Cannot move items into 'Other'; undo a manual assignment instead".to_owned(),
        ));
    }
    let target_id = Uuid::parse_str(target_id_str)
        .map_err(|_| RepoError::BadRequest("Collection ID must be a UUID".to_owned()))?;

    let mut seen = HashSet::with_capacity(item_ids.len());
    let deduped_ids: Vec<Uuid> = item_ids
        .into_iter()
        .filter(|id| seen.insert(*id))
        .collect();

    if deduped_ids.is_empty() {
        return Err(RepoError::BadRequest(
            "item_ids must contain at least one item ID".to_owned(),
        ));
    }
    if deduped_ids.len() > MAX_BULK_MOVE_ITEMS {
        return Err(RepoError::BadRequest(format!(
            "Cannot move more than {MAX_BULK_MOVE_ITEMS} items in a single request"
        )));
    }

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let target_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM collections WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4)",
    )
    .bind(target_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_one(&mut *transaction)
    .await?;
    if !target_exists {
        return Err(RepoError::NotFound("Target collection not found".to_owned()));
    }

    // Require every item to belong to the exact same (user_id, platform, platform_account_id) so
    // items can never cross between Main and Alt sub-accounts.
    let existing_item_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM saved_items WHERE user_id = $1 AND platform = $2 AND platform_account_id = $3 AND id = ANY($4)",
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(&deduped_ids)
    .fetch_one(&mut *transaction)
    .await?;
    if existing_item_count != deduped_ids.len() as i64 {
        return Err(RepoError::NotFound(
            "One or more saved items were not found".to_owned(),
        ));
    }

    let already_assigned_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT saved_item_id) FROM saved_item_collections WHERE saved_item_id = ANY($1)",
    )
    .bind(&deduped_ids)
    .fetch_one(&mut *transaction)
    .await?;
    if already_assigned_count > 0 {
        return Err(RepoError::Conflict {
            message: "Only unassigned posts from 'Other' can be moved into a collection".to_owned(),
            conflicting_collection: None,
        });
    }

    sqlx::query(
        r#"
        INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
        SELECT item_id, $1, 'manual'
        FROM unnest($2::uuid[]) AS item_id
        "#,
    )
    .bind(target_id)
    .bind(&deduped_ids)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(
        user_id,
        platform,
        %account_id,
        collection_id = %target_id,
        moved_count = deduped_ids.len(),
        "Moved unassigned items into collection"
    );
    Ok(MoveItemsResult {
        collection_id: target_id,
        moved_count: deduped_ids.len(),
        moved_item_ids: deduped_ids,
    })
}

/// Undoes a manual collection assignment within `account_id`, returning the post to `"Other"` if
/// it has no other collections.
pub async fn undo_manual_item_move(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    collection_id_str: &str,
    item_id: Uuid,
) -> Result<UndoItemMoveResult, RepoError> {
    if collection_id_str == OTHER_COLLECTION_ID {
        return Err(RepoError::BadRequest(
            "Items in 'Other' are already unassigned".to_owned(),
        ));
    }
    let collection_id = Uuid::parse_str(collection_id_str)
        .map_err(|_| RepoError::BadRequest("Collection ID must be a UUID".to_owned()))?;

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let membership_source: Option<String> = sqlx::query_scalar(
        r#"
        SELECT sic.source
        FROM saved_item_collections sic
        INNER JOIN collections c ON c.id = sic.collection_id
        INNER JOIN saved_items si ON si.id = sic.saved_item_id
        WHERE c.user_id = $1
          AND si.user_id = $1
          AND c.platform = $2
          AND si.platform = $2
          AND c.platform_account_id = $3
          AND si.platform_account_id = $3
          AND sic.collection_id = $4
          AND sic.saved_item_id = $5
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(collection_id)
    .bind(item_id)
    .fetch_optional(&mut *transaction)
    .await?;

    let membership_source = membership_source
        .ok_or_else(|| RepoError::NotFound("Item is not in this collection".to_owned()))?;
    if membership_source != "manual" {
        return Err(RepoError::Forbidden(
            "Imported collection items cannot be removed".to_owned(),
        ));
    }

    sqlx::query(
        r#"
        DELETE FROM saved_item_collections
        WHERE collection_id = $1
          AND saved_item_id = $2
          AND source = 'manual'
        "#,
    )
    .bind(collection_id)
    .bind(item_id)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(user_id, platform, %account_id, %collection_id, %item_id, "Undid manual collection assignment");
    Ok(UndoItemMoveResult {
        collection_id,
        item_id,
        undone: true,
    })
}

/// Moves a manually-assigned item from one collection to a different collection within the same
/// `account_id`.
pub async fn reassign_manual_item(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
    item_id: Uuid,
    from_collection_id: Uuid,
    to_collection_id: Uuid,
) -> Result<ReassignItemResult, RepoError> {
    if from_collection_id == to_collection_id {
        return Err(RepoError::BadRequest(
            "Target collection must be different from the source collection".to_owned(),
        ));
    }

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key(platform, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let target_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM collections WHERE id = $1 AND user_id = $2 AND platform = $3 AND platform_account_id = $4)",
    )
    .bind(to_collection_id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .fetch_one(&mut *transaction)
    .await?;
    if !target_exists {
        return Err(RepoError::NotFound("Target collection not found".to_owned()));
    }

    let membership_source: Option<String> = sqlx::query_scalar(
        r#"
        SELECT sic.source
        FROM saved_item_collections sic
        INNER JOIN collections c ON c.id = sic.collection_id
        INNER JOIN saved_items si ON si.id = sic.saved_item_id
        WHERE c.user_id = $1
          AND si.user_id = $1
          AND c.platform = $2
          AND si.platform = $2
          AND c.platform_account_id = $3
          AND si.platform_account_id = $3
          AND sic.collection_id = $4
          AND sic.saved_item_id = $5
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .bind(from_collection_id)
    .bind(item_id)
    .fetch_optional(&mut *transaction)
    .await?;

    let membership_source = membership_source
        .ok_or_else(|| RepoError::NotFound("Item is not in the source collection".to_owned()))?;
    if membership_source != "manual" {
        return Err(RepoError::Forbidden(
            "Imported collection items cannot be moved".to_owned(),
        ));
    }

    let already_in_target: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM saved_item_collections
            WHERE collection_id = $1 AND saved_item_id = $2
        )
        "#,
    )
    .bind(to_collection_id)
    .bind(item_id)
    .fetch_one(&mut *transaction)
    .await?;
    if already_in_target {
        return Err(RepoError::Conflict {
            message: "Item already belongs to the target collection".to_owned(),
            conflicting_collection: None,
        });
    }

    sqlx::query(
        r#"
        DELETE FROM saved_item_collections
        WHERE collection_id = $1
          AND saved_item_id = $2
          AND source = 'manual'
        "#,
    )
    .bind(from_collection_id)
    .bind(item_id)
    .execute(&mut *transaction)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
        VALUES ($1, $2, 'manual')
        "#,
    )
    .bind(item_id)
    .bind(to_collection_id)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(
        user_id,
        platform,
        %account_id,
        %item_id,
        %from_collection_id,
        %to_collection_id,
        "Reassigned manual item between collections"
    );
    Ok(ReassignItemResult {
        item_id,
        from_collection_id,
        to_collection_id,
    })
}
