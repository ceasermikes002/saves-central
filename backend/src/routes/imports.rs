//! Instagram export multipart upload and import batch status handlers.

use crate::{
    error::ApiError,
    platforms,
    repositories::platform_accounts::resolve_platform_account,
    routes::{AppState, PlatformQuery, no_store_headers},
};
use axum::{
    Json,
    extract::{Multipart, Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use rs_auth::axum::extract::CurrentUser;
use serde::Serialize;
use serde_json::Value;
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

/// Result and status fields for an import batch.
#[derive(Serialize)]
pub(crate) struct BatchResponse {
    pub(crate) id: Uuid,
    pub(crate) platform: String,
    pub(crate) account_id: Uuid,
    pub(crate) status: String,
    pub(crate) total_items: Option<i32>,
    pub(crate) total_collections: Option<i32>,
    pub(crate) imported_items: Option<i32>,
    pub(crate) imported_collections: Option<i32>,
    pub(crate) discrepancies: Vec<Value>,
    pub(crate) error_message: Option<String>,
    pub(crate) started_at: DateTime<Utc>,
    pub(crate) completed_at: Option<DateTime<Utc>>,
}

/// Summary of the most recent completed manual upload for a platform account.
///
/// Used by the frontend to show how long ago the user last imported manually
/// uploaded exports (such as Instagram JSON exports) without pushing notifications.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct ManualImportStatusResponse {
    pub(crate) platform: String,
    pub(crate) account_id: Uuid,
    pub(crate) has_import: bool,
    pub(crate) last_batch_id: Option<Uuid>,
    pub(crate) last_imported_at: Option<DateTime<Utc>>,
    pub(crate) imported_items: Option<i32>,
    pub(crate) imported_collections: Option<i32>,
    pub(crate) total_saved_items: i64,
}

/// Validates the `?platform=` parameter for manual-import freshness queries.
/// Defaults to `"instagram"` when omitted or blank; rejects non-manual platforms such as `"x"`.
fn parse_manual_import_platform(raw: Option<&str>) -> Result<&'static str, ApiError> {
    match raw.map(str::trim) {
        None | Some("") | Some("instagram") => Ok("instagram"),
        Some("youtube") => Ok("youtube"),
        Some("pinterest") => Ok("pinterest"),
        Some("tiktok") => Ok("tiktok"),
        Some(other) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!(
                "Unsupported manual import platform '{other}'; expected 'instagram', 'youtube', 'pinterest', or 'tiktok'"
            ),
        )),
    }
}

/// Reads the user's latest completed manual upload (`trigger_source = 'upload'`) and current
/// saved-item count for `(platform, account_id)` in a single round-trip.
///
/// Failed or in-progress batches are intentionally ignored so a failed retry never hides when
/// the user's library was last successfully refreshed.
async fn fetch_manual_import_status(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
) -> Result<ManualImportStatusResponse, sqlx::Error> {
    let row = sqlx::query_as::<
        _,
        (
            Option<Uuid>,
            Option<DateTime<Utc>>,
            Option<i32>,
            Option<i32>,
            i64,
        ),
    >(
        r#"
        SELECT
            b.id,
            COALESCE(b.completed_at, b.started_at) AS last_imported_at,
            b.imported_items,
            b.imported_collections,
            (
                SELECT COUNT(*)
                FROM saved_items si
                WHERE si.user_id = $1 AND si.platform_account_id = $2
            ) AS total_saved_items
        FROM (SELECT 1) AS anchor
        LEFT JOIN LATERAL (
            SELECT id, completed_at, started_at, imported_items, imported_collections
            FROM import_batches
            WHERE user_id = $1
              AND platform_account_id = $2
              AND status = 'completed'
              AND trigger_source = 'upload'
            ORDER BY completed_at DESC NULLS LAST, started_at DESC
            LIMIT 1
        ) b ON TRUE
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_one(pool)
    .await?;

    Ok(ManualImportStatusResponse {
        platform: platform.to_owned(),
        account_id,
        has_import: row.0.is_some(),
        last_batch_id: row.0,
        last_imported_at: row.1,
        imported_items: row.2,
        imported_collections: row.3,
        total_saved_items: row.4,
    })
}

/// Creates a processing batch owned by `user_id` for a manual platform account export.
pub(crate) async fn create_batch_for_platform(
    pool: &PgPool,
    user_id: i64,
    platform: &str,
    account_id: Uuid,
) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO import_batches (id, user_id, platform, platform_account_id, status) VALUES ($1, $2, $3, $4, 'processing')",
    )
    .bind(id)
    .bind(user_id)
    .bind(platform)
    .bind(account_id)
    .execute(pool)
    .await?;
    Ok(id)
}

/// Creates a processing batch owned by `user_id` before an Instagram import is parsed.
pub(crate) async fn create_batch(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
) -> Result<Uuid, sqlx::Error> {
    create_batch_for_platform(pool, user_id, "instagram", account_id).await
}

/// Marks an import batch owned by `user_id` as failed and stores its error message.
async fn fail_batch(
    pool: &PgPool,
    user_id: i64,
    id: Uuid,
    message: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE import_batches SET status = 'failed', error_message = $3, completed_at = NOW() WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user_id)
    .bind(message)
    .execute(pool)
    .await?;
    Ok(())
}

/// Fetches a single import batch owned by `user_id`.
async fn fetch_batch(pool: &PgPool, user_id: i64, id: Uuid) -> Result<BatchResponse, ApiError> {
    let row = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Uuid,
            String,
            Option<i32>,
            Option<i32>,
            Option<i32>,
            Option<i32>,
            Value,
            Option<String>,
            DateTime<Utc>,
            Option<DateTime<Utc>>,
        ),
    >(
        r#"
        SELECT id, platform, platform_account_id, status, total_items, total_collections,
               imported_items, imported_collections, discrepancies,
               error_message, started_at, completed_at
        FROM import_batches
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Could not retrieve import batch: {error}"),
        )
    })?
    .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Import batch not found"))?;

    Ok(BatchResponse {
        id: row.0,
        platform: row.1,
        account_id: row.2,
        status: row.3,
        total_items: row.4,
        total_collections: row.5,
        imported_items: row.6,
        imported_collections: row.7,
        discrepancies: row.8.as_array().cloned().unwrap_or_default(),
        error_message: row.9,
        started_at: row.10,
        completed_at: row.11,
    })
}

/// Accepts both Instagram export files and imports their saved posts and collections.
pub(crate) async fn import_instagram(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    let user_id = user.id;
    let account =
        resolve_platform_account(&state.pool, user_id, "instagram", query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user_id, &account.slot)
        .await?;

    let batch_id = create_batch(&state.pool, user_id, account.id)
        .await
        .map_err(|error| {
            tracing::error!(user_id, account_id = %account.id, error = %error, "Failed to create import batch");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not create import batch",
            )
        })?;
    tracing::info!(user_id, account_id = %account.id, %batch_id, "Started Instagram import batch");

    let mut saved_posts = None;
    let mut saved_collections = None;
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                let message = format!("Invalid multipart upload: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };
        let name = field.name().unwrap_or_default().to_owned();
        let bytes = match field.bytes().await {
            Ok(bytes) => bytes,
            Err(error) => {
                let message = format!("Could not read {name}: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };
        if name != "saved_posts" && name != "saved_collections" {
            continue;
        }
        let target = if name == "saved_posts" {
            &mut saved_posts
        } else {
            &mut saved_collections
        };
        if target.replace(bytes.to_vec()).is_some() {
            let message = format!("Duplicate multipart field: {name}");
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|error| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("Could not record import failure: {error}"),
                    )
                })?;
            return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
        }
    }

    let result = tokio::task::spawn_blocking(move || {
        let posts: Value = {
            let bytes = saved_posts.ok_or_else(|| "Missing saved_posts upload".to_owned())?;
            serde_json::from_slice(&bytes)
                .map_err(|error| format!("saved_posts is not valid JSON: {error}"))?
        };
        let collections: Value = {
            let bytes =
                saved_collections.ok_or_else(|| "Missing saved_collections upload".to_owned())?;
            serde_json::from_slice(&bytes)
                .map_err(|error| format!("saved_collections is not valid JSON: {error}"))?
        };
        platforms::instagram::model::parse(posts, collections)
    })
    .await
    .map_err(|error| {
        tracing::error!(user_id, %batch_id, error = %error, "Instagram import parse task panicked");
        ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            "Failed to parse Instagram export",
        )
    })?;

    let import = match result {
        Ok(import) => {
            tracing::info!(
                user_id,
                %batch_id,
                items = import.items.len(),
                collections = import.collections.len(),
                discrepancies = import.discrepancies.len(),
                "Parsed Instagram export files"
            );
            import
        }
        Err(message) => {
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|error| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("Could not record import failure: {error}"),
                    )
                })?;
            return Err(ApiError::for_batch(
                StatusCode::UNPROCESSABLE_ENTITY,
                batch_id,
                message,
            ));
        }
    };

    if let Err(error) =
        platforms::instagram::importer::persist(&state.pool, user_id, account.id, batch_id, import)
            .await
    {
        tracing::error!(user_id, %batch_id, error = %error, "Failed to persist Instagram import");
        let message = format!("Could not persist Instagram import: {error}");
        fail_batch(&state.pool, user_id, batch_id, &message)
            .await
            .map_err(|failure| {
                ApiError::for_batch(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    batch_id,
                    format!("{message}; could not record failure: {failure}"),
                )
            })?;
        return Err(ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            message,
        ));
    }

    Ok(Json(fetch_batch(&state.pool, user_id, batch_id).await?))
}

/// Accepts one or more Google Takeout YouTube playlist CSV files (`playlists.csv` and/or
/// `*-videos.csv`), enriches missing video titles/channels via YouTube oEmbed, and persists them.
pub(crate) async fn import_youtube(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    let user_id = user.id;
    let account =
        resolve_platform_account(&state.pool, user_id, "youtube", query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user_id, &account.slot)
        .await?;

    let batch_id = create_batch_for_platform(&state.pool, user_id, "youtube", account.id)
        .await
        .map_err(|error| {
            tracing::error!(user_id, account_id = %account.id, error = %error, "Failed to create YouTube import batch");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not create import batch",
            )
        })?;
    tracing::info!(user_id, account_id = %account.id, %batch_id, "Started YouTube import batch");

    const MAX_YOUTUBE_FILES: usize = 200;
    let mut uploaded_files: Vec<platforms::youtube::model::UploadedCsvFile> = Vec::new();

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                let message = format!("Invalid multipart upload: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        let field_name = field.name().unwrap_or_default().to_owned();
        if field_name != "files" && field_name != "playlists" && field_name != "file" {
            continue;
        }
        if uploaded_files.len() >= MAX_YOUTUBE_FILES {
            let message = format!("Too many CSV files uploaded (maximum {MAX_YOUTUBE_FILES}).");
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|failure| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("{message}; could not record failure: {failure}"),
                    )
                })?;
            return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
        }

        let filename = field
            .file_name()
            .map(str::to_owned)
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| format!("playlist-{}.csv", uploaded_files.len() + 1));

        let bytes = match field.bytes().await {
            Ok(bytes) => bytes,
            Err(error) => {
                let message = format!("Could not read {filename}: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        uploaded_files.push(platforms::youtube::model::UploadedCsvFile {
            filename,
            bytes: bytes.to_vec(),
        });
    }

    let parse_result = tokio::task::spawn_blocking(move || {
        platforms::youtube::model::parse(uploaded_files)
    })
    .await
    .map_err(|error| {
        tracing::error!(user_id, %batch_id, error = %error, "YouTube import parse task panicked");
        ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            "Failed to parse YouTube export",
        )
    })?;

    let mut import = match parse_result {
        Ok(import) => {
            tracing::info!(
                user_id,
                %batch_id,
                items = import.items.len(),
                collections = import.collections.len(),
                discrepancies = import.discrepancies.len(),
                "Parsed YouTube Takeout CSV files"
            );
            import
        }
        Err(message) => {
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|error| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("Could not record import failure: {error}"),
                    )
                })?;
            return Err(ApiError::for_batch(
                StatusCode::UNPROCESSABLE_ENTITY,
                batch_id,
                message,
            ));
        }
    };

    // Best-effort keyless YouTube oEmbed lookup for newly imported videos so video titles
    // and channel names are immediately searchable across All Saves and AI search.
    let identity_keys: Vec<String> = import
        .items
        .iter()
        .map(|item| item.identity_key.clone())
        .collect();
    let already_titled = platforms::youtube::oembed::load_already_titled_video_ids(
        &state.pool,
        user_id,
        account.id,
        &identity_keys,
    )
    .await
    .unwrap_or_default();
    let enriched =
        platforms::youtube::oembed::enrich_missing_metadata(&mut import.items, &already_titled)
            .await;
    tracing::info!(
        user_id,
        account_id = %account.id,
        %batch_id,
        enriched,
        already_titled = already_titled.len(),
        "Completed YouTube oEmbed metadata enrichment"
    );

    if let Err(error) =
        platforms::youtube::importer::persist(&state.pool, user_id, account.id, batch_id, import)
            .await
    {
        tracing::error!(user_id, %batch_id, error = %error, "Failed to persist YouTube import");
        let message = format!("Could not persist YouTube import: {error}");
        fail_batch(&state.pool, user_id, batch_id, &message)
            .await
            .map_err(|failure| {
                ApiError::for_batch(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    batch_id,
                    format!("{message}; could not record failure: {failure}"),
                )
            })?;
        return Err(ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            message,
        ));
    }

    Ok(Json(fetch_batch(&state.pool, user_id, batch_id).await?))
}

/// Accepts one or more Pinterest Subject Access Request HTML files (`0001.html`, `0002.html`, …)
/// under the `files` multipart field name and imports pins and boards for the signed-in user.
pub(crate) async fn import_pinterest(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    const MAX_PINTEREST_FILES: usize = 64;

    let user_id = user.id;
    let account =
        resolve_platform_account(&state.pool, user_id, "pinterest", query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user_id, &account.slot)
        .await?;

    let batch_id = create_batch_for_platform(&state.pool, user_id, "pinterest", account.id)
        .await
        .map_err(|error| {
            tracing::error!(user_id, account_id = %account.id, error = %error, "Failed to create Pinterest import batch");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not create import batch",
            )
        })?;
    tracing::info!(user_id, account_id = %account.id, %batch_id, "Started Pinterest import batch");

    let mut uploaded_files: Vec<platforms::pinterest::model::PinterestUploadedFile> = Vec::new();
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                let message = format!("Invalid multipart upload: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        let field_name = field.name().unwrap_or_default().to_owned();
        if field_name != "files" && field_name != "file" {
            continue;
        }
        if uploaded_files.len() >= MAX_PINTEREST_FILES {
            let message = format!(
                "Too many HTML files uploaded (maximum {MAX_PINTEREST_FILES})."
            );
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|failure| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("{message}; could not record failure: {failure}"),
                    )
                })?;
            return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
        }

        let filename = field
            .file_name()
            .map(str::to_owned)
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| format!("pins-{}.html", uploaded_files.len() + 1));

        let bytes = match field.bytes().await {
            Ok(bytes) => bytes,
            Err(error) => {
                let message = format!("Could not read {filename}: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        uploaded_files.push(platforms::pinterest::model::PinterestUploadedFile {
            filename,
            bytes: bytes.to_vec(),
        });
    }

    let parse_result = tokio::task::spawn_blocking(move || {
        platforms::pinterest::model::parse(uploaded_files)
    })
    .await
    .map_err(|error| {
        tracing::error!(user_id, %batch_id, error = %error, "Pinterest import parse task panicked");
        ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            "Failed to parse Pinterest export",
        )
    })?;

    let import = match parse_result {
        Ok(import) => {
            tracing::info!(
                user_id,
                %batch_id,
                items = import.items.len(),
                collections = import.collections.len(),
                discrepancies = import.discrepancies.len(),
                "Parsed Pinterest SAR HTML files"
            );
            import
        }
        Err(message) => {
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|error| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("Could not record import failure: {error}"),
                    )
                })?;
            return Err(ApiError::for_batch(
                StatusCode::UNPROCESSABLE_ENTITY,
                batch_id,
                message,
            ));
        }
    };

    if let Err(error) =
        platforms::pinterest::importer::persist(&state.pool, user_id, account.id, batch_id, import)
            .await
    {
        tracing::error!(user_id, %batch_id, error = %error, "Failed to persist Pinterest import");
        let message = format!("Could not persist Pinterest import: {error}");
        fail_batch(&state.pool, user_id, batch_id, &message)
            .await
            .map_err(|failure| {
                ApiError::for_batch(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    batch_id,
                    format!("{message}; could not record failure: {failure}"),
                )
            })?;
        return Err(ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            message,
        ));
    }

    Ok(Json(fetch_batch(&state.pool, user_id, batch_id).await?))
}

/// Accepts one or more TikTok JSON data export files (`user_data_tiktok.json`) under the `file`
/// or `files` multipart field and imports Favorite Videos and empty Favorite Collections.
///
/// Likes, Favorite Sounds, and Favorite Hashtags are intentionally skipped; imported videos start
/// in `Other` ready to be organized into the pre-created Favorite Collections.
pub(crate) async fn import_tiktok(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    const MAX_TIKTOK_FILES: usize = 8;

    let user_id = user.id;
    let account =
        resolve_platform_account(&state.pool, user_id, "tiktok", query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user_id, &account.slot)
        .await?;

    let batch_id = create_batch_for_platform(&state.pool, user_id, "tiktok", account.id)
        .await
        .map_err(|error| {
            tracing::error!(user_id, account_id = %account.id, error = %error, "Failed to create TikTok import batch");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not create import batch",
            )
        })?;
    tracing::info!(user_id, account_id = %account.id, %batch_id, "Started TikTok import batch");

    let mut uploaded_files: Vec<platforms::tiktok::model::TikTokUploadedFile> = Vec::new();
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                let message = format!("Invalid multipart upload: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        let field_name = field.name().unwrap_or_default().to_owned();
        if field_name != "files" && field_name != "file" {
            continue;
        }
        if uploaded_files.len() >= MAX_TIKTOK_FILES {
            let message = format!(
                "Too many JSON files uploaded (maximum {MAX_TIKTOK_FILES})."
            );
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|failure| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("{message}; could not record failure: {failure}"),
                    )
                })?;
            return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
        }

        let filename = field
            .file_name()
            .map(str::to_owned)
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| "user_data_tiktok.json".to_owned());

        let bytes = match field.bytes().await {
            Ok(bytes) => bytes,
            Err(error) => {
                let message = format!("Could not read {filename}: {error}");
                fail_batch(&state.pool, user_id, batch_id, &message)
                    .await
                    .map_err(|failure| {
                        ApiError::for_batch(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            batch_id,
                            format!("{message}; could not record failure: {failure}"),
                        )
                    })?;
                return Err(ApiError::for_batch(StatusCode::BAD_REQUEST, batch_id, message));
            }
        };

        uploaded_files.push(platforms::tiktok::model::TikTokUploadedFile {
            filename,
            bytes: bytes.to_vec(),
        });
    }

    let parse_result = tokio::task::spawn_blocking(move || {
        platforms::tiktok::model::parse(uploaded_files)
    })
    .await
    .map_err(|error| {
        tracing::error!(user_id, %batch_id, error = %error, "TikTok import parse task panicked");
        ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            "Failed to parse TikTok export",
        )
    })?;

    let mut import = match parse_result {
        Ok(import) => {
            tracing::info!(
                user_id,
                %batch_id,
                items = import.items.len(),
                collections = import.collections.len(),
                discrepancies = import.discrepancies.len(),
                "Parsed TikTok JSON export"
            );
            import
        }
        Err(message) => {
            fail_batch(&state.pool, user_id, batch_id, &message)
                .await
                .map_err(|error| {
                    ApiError::for_batch(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        batch_id,
                        format!("Could not record import failure: {error}"),
                    )
                })?;
            return Err(ApiError::for_batch(
                StatusCode::UNPROCESSABLE_ENTITY,
                batch_id,
                message,
            ));
        }
    };

    // Best-effort TikTok watch-page metadata extraction: enrich the newest unenriched items
    // inline so the top of the library is immediately searchable, then backfill all remaining
    // unenriched favorites politely in the background after persisting.
    let identity_keys: Vec<String> = import
        .items
        .iter()
        .map(|item| item.identity_key.clone())
        .collect();
    let already_enriched = platforms::tiktok::oembed::load_already_enriched_video_ids(
        &state.pool,
        user_id,
        &identity_keys,
    )
    .await
    .unwrap_or_default();
    let (enriched, remaining_enrichment_targets) =
        platforms::tiktok::oembed::enrich_missing_metadata(&mut import.items, &already_enriched)
            .await;
    tracing::info!(
        user_id,
        %batch_id,
        enriched,
        already_enriched = already_enriched.len(),
        queued_background = remaining_enrichment_targets.len(),
        "Completed inline TikTok metadata enrichment"
    );

    if let Err(error) =
        platforms::tiktok::importer::persist(&state.pool, user_id, account.id, batch_id, import)
            .await
    {
        tracing::error!(user_id, %batch_id, error = %error, "Failed to persist TikTok import");
        let message = format!("Could not persist TikTok import: {error}");
        fail_batch(&state.pool, user_id, batch_id, &message)
            .await
            .map_err(|failure| {
                ApiError::for_batch(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    batch_id,
                    format!("{message}; could not record failure: {failure}"),
                )
            })?;
        return Err(ApiError::for_batch(
            StatusCode::INTERNAL_SERVER_ERROR,
            batch_id,
            message,
        ));
    }

    platforms::tiktok::oembed::spawn_background_enrichment(
        state.pool.clone(),
        user_id,
        remaining_enrichment_targets,
    );

    Ok(Json(fetch_batch(&state.pool, user_id, batch_id).await?))
}

/// Retrieves the status and outcome of an import batch owned by the signed-in user.
pub(crate) async fn get_batch(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BatchResponse>, ApiError> {
    Ok(Json(fetch_batch(&state.pool, user.id, id).await?))
}

/// Returns the latest completed manual import metadata for a platform account (defaults to
/// `"instagram"` and its `main` account).
pub(crate) async fn get_import_status(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<ManualImportStatusResponse>), ApiError> {
    let platform = parse_manual_import_platform(query.platform.as_deref())?;
    let account =
        resolve_platform_account(&state.pool, user.id, platform, query.account_id).await?;
    let status = fetch_manual_import_status(&state.pool, user.id, platform, account.id)
        .await
        .map_err(|error| {
            tracing::error!(
                user_id = user.id,
                platform,
                account_id = %account.id,
                error = %error,
                "Failed to read manual import status"
            );
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not retrieve import status",
            )
        })?;
    Ok((no_store_headers(), Json(status)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_supported_manual_import_platforms() {
        assert_eq!(parse_manual_import_platform(None).ok(), Some("instagram"));
        assert_eq!(parse_manual_import_platform(Some("")).ok(), Some("instagram"));
        assert_eq!(
            parse_manual_import_platform(Some("  instagram  ")).ok(),
            Some("instagram")
        );
        assert_eq!(
            parse_manual_import_platform(Some("youtube")).ok(),
            Some("youtube")
        );
        assert_eq!(
            parse_manual_import_platform(Some("pinterest")).ok(),
            Some("pinterest")
        );
        assert_eq!(
            parse_manual_import_platform(Some("tiktok")).ok(),
            Some("tiktok")
        );
    }

    #[test]
    fn rejects_non_manual_or_unknown_import_platforms() {
        assert!(parse_manual_import_platform(Some("x")).is_err());
        assert!(parse_manual_import_platform(Some("reddit")).is_err());
    }
}
