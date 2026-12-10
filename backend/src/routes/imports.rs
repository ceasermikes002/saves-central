//! Instagram export multipart upload and import batch status handlers.

use crate::{error::ApiError, platforms, routes::AppState};
use axum::{
    Json,
    extract::{Multipart, Path, State},
    http::StatusCode,
};
use chrono::{DateTime, Utc};
use rs_auth::axum::extract::CurrentUser;
use serde::Serialize;
use serde_json::Value;
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

/// Result and status fields for an Instagram import batch.
#[derive(Serialize)]
pub(crate) struct BatchResponse {
    pub(crate) id: Uuid,
    pub(crate) platform: String,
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

/// Creates a processing batch owned by `user_id` before an Instagram import is parsed.
pub(crate) async fn create_batch(pool: &PgPool, user_id: i64) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO import_batches (id, user_id, platform, status) VALUES ($1, $2, 'instagram', 'processing')",
    )
    .bind(id)
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(id)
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
        SELECT id, platform, status, total_items, total_collections,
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
        status: row.2,
        total_items: row.3,
        total_collections: row.4,
        imported_items: row.5,
        imported_collections: row.6,
        discrepancies: row.7.as_array().cloned().unwrap_or_default(),
        error_message: row.8,
        started_at: row.9,
        completed_at: row.10,
    })
}

/// Accepts both Instagram export files and imports their saved posts and collections.
pub(crate) async fn import_instagram(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    let user_id = user.id;
    let batch_id = create_batch(&state.pool, user_id).await.map_err(|error| {
        tracing::error!(user_id, error = %error, "Failed to create import batch");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not create import batch",
        )
    })?;
    tracing::info!(user_id, %batch_id, "Started Instagram import batch");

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
        platforms::instagram::importer::persist(&state.pool, user_id, batch_id, import).await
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

/// Retrieves the status and outcome of an import batch owned by the signed-in user.
pub(crate) async fn get_batch(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BatchResponse>, ApiError> {
    Ok(Json(fetch_batch(&state.pool, user.id, id).await?))
}
