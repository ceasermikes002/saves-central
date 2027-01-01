//! PostgreSQL queries and transactional mutations for per-platform social accounts (`main` and `alt`).
//!
//! Each user may maintain up to two strictly isolated accounts per platform: a permanent `main`
//! slot (lazily provisioned on first access) and an optional `alt` slot (Pro-gated on creation,
//! renameable, and deletable). All saves, collections, import batches, OAuth connections, and
//! synced playlists are scoped to a concrete `platform_account_id`.

use crate::repositories::collections::RepoError;
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

/// Slot identifier for a platform's primary (default) account.
pub const SLOT_MAIN: &str = "main";

/// Slot identifier for a platform's optional secondary account.
pub const SLOT_ALT: &str = "alt";

/// Default display label assigned when provisioning a platform's `main` account.
pub const DEFAULT_MAIN_LABEL: &str = "Main";

/// Default display label assigned when creating a platform's `alt` account without a custom label.
pub const DEFAULT_ALT_LABEL: &str = "Alt";

/// Maximum allowed length (in Unicode scalar values) for a platform account label.
pub const MAX_ACCOUNT_LABEL_LEN: usize = 40;

/// Builds a per-user, per-platform-account advisory lock key shared between collection mutations
/// and platform importers so concurrent writes on `main` and `alt` never race or block each other.
pub fn account_collections_lock_key(platform: &str, user_id: i64, account_id: Uuid) -> String {
    format!("saves_central:{platform}_collections:{user_id}:{account_id}")
}

/// Full database row representation of a `platform_accounts` record.
#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
pub struct PlatformAccountRow {
    pub id: Uuid,
    pub platform: String,
    pub slot: String,
    pub label: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Public platform account summary including isolated item and collection counts.
#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
pub struct PlatformAccountSummary {
    pub id: Uuid,
    pub platform: String,
    pub slot: String,
    pub label: String,
    pub item_count: i64,
    pub collection_count: i64,
    pub created_at: DateTime<Utc>,
}

/// Lightweight resolved platform account reference used across importers, collections, and items.
#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
pub struct ResolvedPlatformAccount {
    pub id: Uuid,
    pub platform: String,
    pub slot: String,
    pub label: String,
}

/// Outcome returned after permanently deleting an `alt` platform account and its isolated data.
#[derive(Debug, Clone, Serialize)]
pub struct DeletePlatformAccountResult {
    pub deleted_account_id: Uuid,
    pub platform: String,
    pub deleted_items: i64,
    pub deleted_collections: i64,
}

/// Validates and normalizes an account slot (`"main"` or `"alt"`), defaulting empty/omitted values
/// to `"main"`.
pub fn parse_account_slot(raw: Option<&str>) -> Result<&'static str, RepoError> {
    match raw.map(str::trim) {
        None | Some("") | Some(SLOT_MAIN) => Ok(SLOT_MAIN),
        Some(SLOT_ALT) => Ok(SLOT_ALT),
        Some(other) => Err(RepoError::BadRequest(format!(
            "Unsupported account slot '{other}'; expected 'main' or 'alt'"
        ))),
    }
}

/// Validates a required platform identifier without silently defaulting empty values.
pub fn parse_required_platform(raw: &str) -> Result<&'static str, RepoError> {
    match raw.trim() {
        "instagram" => Ok("instagram"),
        "x" => Ok("x"),
        "youtube" => Ok("youtube"),
        "pinterest" => Ok("pinterest"),
        "tiktok" => Ok("tiktok"),
        "" => Err(RepoError::BadRequest(
            "Platform is required; expected 'instagram', 'x', 'youtube', 'pinterest', or 'tiktok'"
                .to_owned(),
        )),
        other => Err(RepoError::BadRequest(format!(
            "Unsupported platform '{other}'; expected 'instagram', 'x', 'youtube', 'pinterest', or 'tiktok'"
        ))),
    }
}

/// Validates an optional platform query filter, returning `Ok(None)` when omitted or blank.
pub fn parse_optional_platform(raw: Option<&str>) -> Result<Option<&'static str>, RepoError> {
    match raw.map(str::trim) {
        None | Some("") => Ok(None),
        Some(value) => parse_required_platform(value).map(Some),
    }
}

/// Validates and trims a user-supplied platform account label.
///
/// Rejects control characters, empty strings, and labels exceeding [`MAX_ACCOUNT_LABEL_LEN`]
/// Unicode scalar values.
pub fn validate_account_label(raw: &str) -> Result<String, RepoError> {
    if raw.chars().any(char::is_control) {
        return Err(RepoError::BadRequest(
            "Account label cannot contain control characters.".to_owned(),
        ));
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(RepoError::BadRequest(
            "Account label must not be empty.".to_owned(),
        ));
    }
    if trimmed.chars().count() > MAX_ACCOUNT_LABEL_LEN {
        return Err(RepoError::BadRequest(format!(
            "Account label must be at most {MAX_ACCOUNT_LABEL_LEN} characters."
        )));
    }
    Ok(trimmed.to_owned())
}

/// Builds a per-user, per-platform advisory lock key serializing account creation, rename, and
/// deletion so sibling label uniqueness cannot race across concurrent requests.
fn platform_accounts_lock_key(user_id: i64, platform: &str) -> String {
    format!("saves_central:platform_accounts:{user_id}:{platform}")
}

/// Idempotently ensures the `main` platform account exists for `(user_id, platform)` and returns it.
///
/// Uses a two-step `INSERT ... ON CONFLICT DO NOTHING` followed by `SELECT` so concurrent first
/// accesses on `READ COMMITTED` always observe the committed row without race failures.
pub async fn ensure_main_account(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
) -> Result<ResolvedPlatformAccount, RepoError> {
    let platform = parse_required_platform(platform)?;

    sqlx::query(
        r#"
        INSERT INTO platform_accounts (user_id, platform, slot, label)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id, platform, slot) DO NOTHING
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(SLOT_MAIN)
    .bind(DEFAULT_MAIN_LABEL)
    .execute(pool)
    .await?;

    let account = sqlx::query_as::<_, ResolvedPlatformAccount>(
        r#"
        SELECT id, platform, slot, label
        FROM platform_accounts
        WHERE user_id = $1 AND platform = $2 AND slot = $3
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(SLOT_MAIN)
    .fetch_one(pool)
    .await?;

    Ok(account)
}

/// Resolves a platform account for `(user_id, platform)`.
///
/// - When `account_id` is `Some(id)`: verifies ownership and platform match, returning
///   [`RepoError::NotFound`] if no matching row exists.
/// - When `account_id` is `None`: idempotently ensures and returns the platform's `main` account.
pub async fn resolve_platform_account(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Option<Uuid>,
) -> Result<ResolvedPlatformAccount, RepoError> {
    let platform = parse_required_platform(platform)?;

    match account_id {
        Some(id) => sqlx::query_as::<_, ResolvedPlatformAccount>(
            r#"
            SELECT id, platform, slot, label
            FROM platform_accounts
            WHERE id = $1 AND user_id = $2 AND platform = $3
            "#,
        )
        .bind(id)
        .bind(user_id)
        .bind(platform)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| RepoError::NotFound("Platform account not found.".to_owned())),
        None => ensure_main_account(pool, user_id, platform).await,
    }
}

/// Resolves a platform account by ID across any platform, verifying it belongs to `user_id`.
pub async fn resolve_account_by_id(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
) -> Result<ResolvedPlatformAccount, RepoError> {
    sqlx::query_as::<_, ResolvedPlatformAccount>(
        r#"
        SELECT id, platform, slot, label
        FROM platform_accounts
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(account_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| RepoError::NotFound("Platform account not found.".to_owned()))
}

/// Lists platform accounts for `user_id`, optionally filtered to a single `platform`.
///
/// When `platform` is `Some(p)`, ensures the `main` account exists first so platform-scoped
/// callers always receive at least the `Main` account. When `platform` is `None`, returns all
/// existing accounts without lazily provisioning rows for unused platforms.
pub async fn list_platform_accounts(
    pool: &PgPool,
    user_id: i64,
    platform: Option<&str>,
) -> Result<Vec<PlatformAccountSummary>, RepoError> {
    let normalized_platform = match platform {
        Some(raw) => {
            let p = parse_required_platform(raw)?;
            ensure_main_account(pool, user_id, p).await?;
            Some(p)
        }
        None => None,
    };

    // Correlated scalar subqueries leverage per-account composite indexes without triggering
    // an M×N Cartesian product between saved_items and collections.
    let rows = sqlx::query_as::<_, PlatformAccountSummary>(
        r#"
        SELECT pa.id,
               pa.platform,
               pa.slot,
               pa.label,
               (
                   SELECT COUNT(*)
                   FROM saved_items si
                   WHERE si.user_id = pa.user_id
                     AND si.platform_account_id = pa.id
               ) AS item_count,
               (
                   SELECT COUNT(*)
                   FROM collections c
                   WHERE c.user_id = pa.user_id
                     AND c.platform_account_id = pa.id
               ) AS collection_count,
               pa.created_at
        FROM platform_accounts pa
        WHERE pa.user_id = $1
          AND ($2::text IS NULL OR pa.platform = $2)
        ORDER BY pa.platform ASC, (pa.slot = 'main') DESC, pa.created_at ASC
        "#,
    )
    .bind(user_id)
    .bind(normalized_platform)
    .fetch_all(pool)
    .await?;

    Ok(rows)
}

/// Creates the secondary (`alt`) account for `(user_id, platform)`.
///
/// Ensures the `main` account exists first, validates `label` (defaulting omitted or blank values
/// to `"Alt"`), rejects case-insensitive label collisions with `main`, and maps duplicate `alt`
/// creation attempts to [`RepoError::Conflict`].
pub async fn create_alt_account(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    label: Option<&str>,
) -> Result<PlatformAccountSummary, RepoError> {
    let platform = parse_required_platform(platform)?;
    let clean_label = match label {
        Some(raw) => {
            if raw.chars().any(char::is_control) {
                return Err(RepoError::BadRequest(
                    "Account label cannot contain control characters.".to_owned(),
                ));
            }
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                DEFAULT_ALT_LABEL.to_owned()
            } else {
                validate_account_label(trimmed)?
            }
        }
        None => DEFAULT_ALT_LABEL.to_owned(),
    };

    let mut tx = pool.begin().await?;
    let lock_key = platform_accounts_lock_key(user_id, platform);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    // Guarantee the platform's Main account exists before creating Alt.
    sqlx::query(
        r#"
        INSERT INTO platform_accounts (user_id, platform, slot, label)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id, platform, slot) DO NOTHING
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(SLOT_MAIN)
    .bind(DEFAULT_MAIN_LABEL)
    .execute(&mut *tx)
    .await?;

    let main_label: String = sqlx::query_scalar(
        r#"
        SELECT label
        FROM platform_accounts
        WHERE user_id = $1 AND platform = $2 AND slot = $3
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(SLOT_MAIN)
    .fetch_one(&mut *tx)
    .await?;

    if clean_label.to_lowercase() == main_label.to_lowercase() {
        return Err(RepoError::Conflict {
            message: format!(
                "Account label '{clean_label}' is already used by your Main account on {platform}."
            ),
            conflicting_collection: None,
        });
    }

    let inserted = sqlx::query_as::<_, PlatformAccountRow>(
        r#"
        INSERT INTO platform_accounts (user_id, platform, slot, label)
        VALUES ($1, $2, $3, $4)
        RETURNING id, platform, slot, label, created_at, updated_at
        "#,
    )
    .bind(user_id)
    .bind(platform)
    .bind(SLOT_ALT)
    .bind(&clean_label)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| map_unique_slot_violation(error, platform))?;

    tx.commit().await?;

    Ok(PlatformAccountSummary {
        id: inserted.id,
        platform: inserted.platform,
        slot: inserted.slot,
        label: inserted.label,
        item_count: 0,
        collection_count: 0,
        created_at: inserted.created_at,
    })
}

/// Renames an existing `main` or `alt` platform account owned by `user_id`.
///
/// Rejects case-insensitive collisions with the sibling account on the same `(user_id, platform)`.
pub async fn rename_platform_account(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    label: &str,
) -> Result<PlatformAccountSummary, RepoError> {
    let clean_label = validate_account_label(label)?;

    let mut tx = pool.begin().await?;

    let existing: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT platform, slot
        FROM platform_accounts
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(account_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;

    let (platform, _slot) =
        existing.ok_or_else(|| RepoError::NotFound("Platform account not found.".to_owned()))?;

    let lock_key = platform_accounts_lock_key(user_id, &platform);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    let sibling_labels: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT label
        FROM platform_accounts
        WHERE user_id = $1 AND platform = $2 AND id <> $3
        "#,
    )
    .bind(user_id)
    .bind(&platform)
    .bind(account_id)
    .fetch_all(&mut *tx)
    .await?;

    let lower_candidate = clean_label.to_lowercase();
    if sibling_labels
        .iter()
        .any(|sibling| sibling.to_lowercase() == lower_candidate)
    {
        return Err(RepoError::Conflict {
            message: format!(
                "Account label '{clean_label}' is already used by another account on {platform}."
            ),
            conflicting_collection: None,
        });
    }

    let updated = sqlx::query(
        r#"
        UPDATE platform_accounts
        SET label = $1,
            updated_at = NOW()
        WHERE id = $2 AND user_id = $3
        "#,
    )
    .bind(&clean_label)
    .bind(account_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    if updated.rows_affected() == 0 {
        return Err(RepoError::NotFound("Platform account not found.".to_owned()));
    }

    let summary = fetch_account_summary(&mut *tx, user_id, account_id)
        .await?
        .ok_or_else(|| RepoError::NotFound("Platform account not found.".to_owned()))?;

    tx.commit().await?;
    Ok(summary)
}

/// Permanently deletes an `alt` platform account and cascades all of its isolated saves,
/// collections, import batches, OAuth connections, and synced playlists.
///
/// Rejects deleting a `main` account with [`RepoError::BadRequest`].
pub async fn delete_alt_account(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
) -> Result<DeletePlatformAccountResult, RepoError> {
    let mut tx = pool.begin().await?;

    let existing: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT platform, slot
        FROM platform_accounts
        WHERE id = $1 AND user_id = $2
        FOR UPDATE
        "#,
    )
    .bind(account_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;

    let (platform, slot) =
        existing.ok_or_else(|| RepoError::NotFound("Platform account not found.".to_owned()))?;

    if slot == SLOT_MAIN {
        return Err(RepoError::BadRequest(
            "The Main account cannot be deleted.".to_owned(),
        ));
    }

    let lock_key = platform_accounts_lock_key(user_id, &platform);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    let deleted_items: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await?;

    let deleted_collections: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM collections
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        DELETE FROM platform_accounts
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(account_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(DeletePlatformAccountResult {
        deleted_account_id: account_id,
        platform,
        deleted_items,
        deleted_collections,
    })
}

async fn fetch_account_summary<'e, E>(
    executor: E,
    user_id: i64,
    account_id: Uuid,
) -> Result<Option<PlatformAccountSummary>, sqlx::Error>
where
    E: PgExecutor<'e>,
{
    sqlx::query_as::<_, PlatformAccountSummary>(
        r#"
        SELECT pa.id,
               pa.platform,
               pa.slot,
               pa.label,
               (
                   SELECT COUNT(*)
                   FROM saved_items si
                   WHERE si.user_id = pa.user_id
                     AND si.platform_account_id = pa.id
               ) AS item_count,
               (
                   SELECT COUNT(*)
                   FROM collections c
                   WHERE c.user_id = pa.user_id
                     AND c.platform_account_id = pa.id
               ) AS collection_count,
               pa.created_at
        FROM platform_accounts pa
        WHERE pa.id = $1 AND pa.user_id = $2
        "#,
    )
    .bind(account_id)
    .bind(user_id)
    .fetch_optional(executor)
    .await
}

fn map_unique_slot_violation(error: sqlx::Error, platform: &str) -> RepoError {
    if let sqlx::Error::Database(ref db_err) = error
        && db_err.code().as_deref() == Some("23505")
    {
        return RepoError::Conflict {
            message: format!("An Alt account already exists for {platform}."),
            conflicting_collection: None,
        };
    }
    RepoError::Database(error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_account_slots() {
        assert_eq!(parse_account_slot(None).ok(), Some(SLOT_MAIN));
        assert_eq!(parse_account_slot(Some("")).ok(), Some(SLOT_MAIN));
        assert_eq!(parse_account_slot(Some("  ")).ok(), Some(SLOT_MAIN));
        assert_eq!(parse_account_slot(Some("main")).ok(), Some(SLOT_MAIN));
        assert_eq!(parse_account_slot(Some(" alt ")).ok(), Some(SLOT_ALT));
        assert!(parse_account_slot(Some("secondary")).is_err());
    }

    #[test]
    fn parses_required_and_optional_platforms() {
        for platform in ["instagram", "x", "youtube", "pinterest", "tiktok"] {
            assert_eq!(parse_required_platform(platform).ok(), Some(platform));
            assert_eq!(
                parse_optional_platform(Some(platform)).ok(),
                Some(Some(platform))
            );
        }
        assert!(parse_required_platform("").is_err());
        assert!(parse_required_platform("threads").is_err());
        assert_eq!(parse_optional_platform(None).ok(), Some(None));
        assert_eq!(parse_optional_platform(Some("  ")).ok(), Some(None));
        assert!(parse_optional_platform(Some("threads")).is_err());
    }

    #[test]
    fn validates_account_labels() {
        assert_eq!(
            validate_account_label("  @creator  ").ok().as_deref(),
            Some("@creator")
        );
        assert!(validate_account_label("").is_err());
        assert!(validate_account_label("   ").is_err());
        assert!(validate_account_label("Work\nAccount").is_err());
        assert!(validate_account_label("Tab\tLabel").is_err());

        let exact_max = "a".repeat(MAX_ACCOUNT_LABEL_LEN);
        assert_eq!(
            validate_account_label(&exact_max).ok().as_deref(),
            Some(exact_max.as_str())
        );

        let too_long = "a".repeat(MAX_ACCOUNT_LABEL_LEN + 1);
        assert!(validate_account_label(&too_long).is_err());
    }
}
