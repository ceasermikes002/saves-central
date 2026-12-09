//! HTTP API for importing Instagram & X saves, managing manual collections, and browsing saved posts.

mod account;
mod auth;
mod config;
mod db;
mod email;
mod home;
mod logging;
mod platforms;
mod repositories;

use account::{
    AccountError, AccountOverviewResponse, DeleteAccountPayload, DeleteAccountResponse,
    UpdateProfilePayload, UpdateProfileResponse,
};
use auth::PgAuthState;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware,
    response::{IntoResponse, Redirect, Response},
    routing::{delete, get, patch, post},
};
use chrono::{DateTime, Utc};
use config::{
    AppConfig, DEFAULT_FRONTEND_URL, DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS,
    DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS,
};
use platforms::x::{
    client::XApiClient,
    crypto::TokenCipher,
    importer::{self as x_importer, SyncTrigger, XSyncError},
    models::XConnectionStatusResponse,
};
use repositories::collections::{
    self as collections_repo, CollectionItemsParams, CollectionItemsResponse, CollectionSummary,
    DeleteCollectionResult, MoveItemsResult, ReassignItemResult, RepoError, UndoItemMoveResult,
    parse_platform,
};
use rs_auth::axum::{auth_router, extract::CurrentUser, middleware::require_auth};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{net::SocketAddr, sync::Arc};
use url::Url;
use uuid::Uuid;

/// Shared application state for request handlers.
#[derive(Clone)]
struct AppState {
    pool: PgPool,
    frontend_url: String,
    auth_cookie_secure: bool,
    x_client: Option<XApiClient>,
    x_cipher: TokenCipher,
}

/// Result and status fields for an Instagram import batch.
#[derive(Serialize)]
struct BatchResponse {
    id: Uuid,
    platform: String,
    status: String,
    total_items: Option<i32>,
    total_collections: Option<i32>,
    imported_items: Option<i32>,
    imported_collections: Option<i32>,
    discrepancies: Vec<Value>,
    error_message: Option<String>,
    started_at: DateTime<Utc>,
    completed_at: Option<DateTime<Utc>>,
}

/// Optional platform query parameter (defaults to `"instagram"` for backward compatibility).
#[derive(Deserialize, Default)]
struct PlatformQuery {
    platform: Option<String>,
}

/// Query parameters for browsing, filtering, and paginating items in a collection.
#[derive(Deserialize)]
struct CollectionItemsQuery {
    platform: Option<String>,
    page: Option<i64>,
    per_page: Option<i64>,
    cursor: Option<String>,
    source: Option<String>,
    q: Option<String>,
}

/// Request payload for creating or renaming a manual collection.
#[derive(Deserialize)]
struct CollectionNamePayload {
    name: String,
    #[serde(default)]
    platform: Option<String>,
}

/// Query parameters sent by X on OAuth 2.0 callback redirects.
#[derive(Deserialize)]
struct XOAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Response returned when initiating an X OAuth 2.0 connection.
#[derive(Serialize)]
struct XConnectResponse {
    authorize_url: String,
}

/// Response returned after completing a manual X bookmark sync.
#[derive(Serialize)]
struct XSyncResponse {
    batch_id: Uuid,
    status: &'static str,
    fetched_items: usize,
    new_items: usize,
    imported_collections: usize,
}

/// Request payload for moving one or more unassigned (`"Other"`) items into a collection.
#[derive(Deserialize)]
struct MoveItemsPayload {
    item_ids: Vec<Uuid>,
}

/// Request payload for reassigning a manually-moved item between collections.
#[derive(Deserialize)]
struct ReassignItemPayload {
    from_collection_id: Uuid,
    to_collection_id: Uuid,
}

/// Error details serialized into an HTTP error response.
#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    id: Option<Uuid>,
    conflicting_collection: Option<String>,
    next_manual_sync_at: Option<DateTime<Utc>>,
    message: String,
}

impl ApiError {
    /// Creates an error response with a status code and message.
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            id: None,
            conflicting_collection: None,
            next_manual_sync_at: None,
            message: message.into(),
        }
    }

    /// Creates an error response tied to a failed import batch.
    fn for_batch(status: StatusCode, id: Uuid, message: impl Into<String>) -> Self {
        Self {
            status,
            id: Some(id),
            conflicting_collection: None,
            next_manual_sync_at: None,
            message: message.into(),
        }
    }
}

impl From<XSyncError> for ApiError {
    fn from(error: XSyncError) -> Self {
        match error {
            XSyncError::NotConnected => Self::new(StatusCode::NOT_FOUND, error.to_string()),
            XSyncError::ReauthRequired(_) => Self::new(StatusCode::UNAUTHORIZED, error.to_string()),
            XSyncError::AlreadyInProgress => Self::new(StatusCode::CONFLICT, error.to_string()),
            XSyncError::CooldownActive {
                next_manual_sync_at,
            } => Self {
                status: StatusCode::TOO_MANY_REQUESTS,
                id: None,
                conflicting_collection: None,
                next_manual_sync_at: Some(next_manual_sync_at),
                message: format!(
                    "Manual X sync is limited to once every 24 hours. Try again after {}.",
                    next_manual_sync_at.to_rfc3339()
                ),
            },
            XSyncError::InvalidOAuthState => Self::new(StatusCode::BAD_REQUEST, error.to_string()),
            XSyncError::Api(api_err) => {
                use platforms::x::client::XApiError;
                match api_err {
                    XApiError::RateLimited { .. } => {
                        Self::new(StatusCode::TOO_MANY_REQUESTS, api_err.to_string())
                    }
                    XApiError::Unauthorized(_) | XApiError::InvalidGrant(_) => {
                        Self::new(StatusCode::UNAUTHORIZED, api_err.to_string())
                    }
                    XApiError::Forbidden(_) => {
                        Self::new(StatusCode::FORBIDDEN, api_err.to_string())
                    }
                    XApiError::Upstream { .. } | XApiError::Network(_) => {
                        Self::new(StatusCode::BAD_GATEWAY, api_err.to_string())
                    }
                }
            }
            XSyncError::Crypto(msg) => {
                tracing::error!(error = %msg, "X token crypto failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal credential decryption error",
                )
            }
            XSyncError::Database(db_err) => {
                tracing::error!(error = %db_err, "X integration database failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

impl From<AccountError> for ApiError {
    fn from(error: AccountError) -> Self {
        if let AccountError::Database(ref db_err) = error {
            tracing::error!(error = %db_err, "Account database operation failed");
        }
        Self::new(error.status_code(), error.client_message())
    }
}

impl From<RepoError> for ApiError {
    fn from(error: RepoError) -> Self {
        match error {
            RepoError::BadRequest(message) => Self::new(StatusCode::BAD_REQUEST, message),
            RepoError::Forbidden(message) => Self::new(StatusCode::FORBIDDEN, message),
            RepoError::NotFound(message) => Self::new(StatusCode::NOT_FOUND, message),
            RepoError::Conflict {
                message,
                conflicting_collection,
            } => Self {
                status: StatusCode::CONFLICT,
                id: None,
                conflicting_collection,
                next_manual_sync_at: None,
                message,
            },
            RepoError::Database(error) => {
                tracing::error!(error = %error, "Database operation failed");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

impl IntoResponse for ApiError {
    /// Converts the error into its configured status code and JSON body.
    fn into_response(self) -> Response {
        if self.status.is_server_error() {
            tracing::error!(
                status = self.status.as_u16(),
                batch_id = ?self.id,
                error = %self.message,
                "Returning server error response"
            );
        } else {
            tracing::warn!(
                status = self.status.as_u16(),
                batch_id = ?self.id,
                conflicting_collection = ?self.conflicting_collection,
                error = %self.message,
                "Returning client error response"
            );
        }
        let mut body = json!({ "error": self.message });
        if let Some(id) = self.id {
            body["id"] = json!(id);
            body["status"] = json!("failed");
        }
        if let Some(conflicting_collection) = self.conflicting_collection {
            body["conflicting_collection"] = json!(conflicting_collection);
        }
        if let Some(next_manual_sync_at) = self.next_manual_sync_at {
            body["next_manual_sync_at"] = json!(next_manual_sync_at);
        }
        (self.status, Json(body)).into_response()
    }
}

/// Creates a processing batch owned by `user_id` before an Instagram import is parsed.
async fn create_batch(pool: &PgPool, user_id: i64) -> Result<Uuid, sqlx::Error> {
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
async fn import_instagram(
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
async fn get_batch(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BatchResponse>, ApiError> {
    Ok(Json(fetch_batch(&state.pool, user.id, id).await?))
}

/// Lists collections for the requested platform (defaults to `"instagram"`).
async fn get_collections(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<Vec<CollectionSummary>>), ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let rows = collections_repo::list_collections(&state.pool, user.id, platform).await?;
    Ok((no_store_headers(), Json(rows)))
}

/// Creates a new manual collection for the requested platform.
async fn create_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<CollectionNamePayload>,
) -> Result<(StatusCode, Json<CollectionSummary>), ApiError> {
    let platform = parse_platform(payload.platform.as_deref().or(query.platform.as_deref()))?;
    let created =
        collections_repo::create_manual_collection(&state.pool, user.id, platform, &payload.name)
            .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// Renames an existing manual collection.
async fn rename_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<CollectionNamePayload>,
) -> Result<Json<CollectionSummary>, ApiError> {
    let platform = parse_platform(payload.platform.as_deref().or(query.platform.as_deref()))?;
    let updated = collections_repo::rename_manual_collection(
        &state.pool,
        user.id,
        platform,
        &id,
        &payload.name,
    )
    .await?;
    Ok(Json(updated))
}

/// Deletes an existing manual collection, returning orphaned items to `"Other"`.
async fn delete_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
) -> Result<Json<DeleteCollectionResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let result =
        collections_repo::delete_manual_collection(&state.pool, user.id, platform, &id).await?;
    Ok(Json(result))
}

/// Returns a page of saved posts and their metadata for a collection.
async fn get_collection_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<CollectionItemsQuery>,
) -> Result<(HeaderMap, Json<CollectionItemsResponse>), ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let response = collections_repo::get_collection_items(
        &state.pool,
        user.id,
        platform,
        &id,
        CollectionItemsParams {
            page: query.page,
            per_page: query.per_page,
            cursor: query.cursor,
            source: query.source,
            query: query.q,
        },
    )
    .await?;
    Ok((no_store_headers(), Json(response)))
}

/// Moves one or more unassigned (`"Other"`) posts into a collection.
async fn move_collection_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<MoveItemsPayload>,
) -> Result<Json<MoveItemsResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let result = collections_repo::move_unassigned_items(
        &state.pool,
        user.id,
        platform,
        &id,
        payload.item_ids,
    )
    .await?;
    Ok(Json(result))
}

/// Undoes a manual collection assignment, returning the item to `"Other"`.
async fn undo_collection_item(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path((collection_id, item_id)): Path<(String, Uuid)>,
    Query(query): Query<PlatformQuery>,
) -> Result<Json<UndoItemMoveResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let result = collections_repo::undo_manual_item_move(
        &state.pool,
        user.id,
        platform,
        &collection_id,
        item_id,
    )
    .await?;
    Ok(Json(result))
}

/// Reassigns a manually-moved item to a different collection.
async fn reassign_item(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(item_id): Path<Uuid>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<ReassignItemPayload>,
) -> Result<Json<ReassignItemResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let result = collections_repo::reassign_manual_item(
        &state.pool,
        user.id,
        platform,
        item_id,
        payload.from_collection_id,
        payload.to_collection_id,
    )
    .await?;
    Ok(Json(result))
}

/// Returns X OAuth connection status, sync cadence windows, and saved bookmark count.
async fn get_x_status(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<XConnectionStatusResponse>), ApiError> {
    let (configured, auto_days, manual_hours) = match state.x_client.as_ref() {
        Some(client) => (
            true,
            client.config().auto_sync_interval_days,
            client.config().manual_sync_cooldown_hours,
        ),
        None => (
            false,
            DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS,
            DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS,
        ),
    };
    let status = x_importer::get_connection_status(
        &state.pool,
        user.id,
        configured,
        auto_days,
        manual_hours,
    )
    .await
    .map_err(|error| {
        tracing::error!(user_id = user.id, error = %error, "Failed to read X connection status");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not retrieve X connection status",
        )
    })?;
    Ok((no_store_headers(), Json(status)))
}

/// Initiates an X OAuth 2.0 PKCE connection flow and returns the X authorization URL.
async fn connect_x(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<Json<XConnectResponse>, ApiError> {
    let client = state.x_client.as_ref().ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "X integration is not configured on this server (missing X_CLIENT_ID / X_CLIENT_SECRET).",
        )
    })?;
    let authorize_url = x_importer::start_oauth_connect(&state.pool, client, user.id).await?;
    Ok(Json(XConnectResponse { authorize_url }))
}

/// Handles X's OAuth 2.0 callback redirect, stores encrypted tokens, starts initial sync, and
/// redirects the browser back to the Saves Central UI.
async fn x_oauth_callback(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<XOAuthCallbackQuery>,
) -> Response {
    let Some(client) = state.x_client.clone() else {
        return Redirect::to(&build_frontend_x_redirect(
            &state.frontend_url,
            "import",
            Some("X integration is not configured on this server."),
            false,
        ))
        .into_response();
    };

    if let Some(err_code) = query.error {
        let message = query
            .error_description
            .filter(|desc| !desc.trim().is_empty())
            .unwrap_or_else(|| {
                if err_code == "access_denied" {
                    "X authorization was cancelled.".to_owned()
                } else {
                    format!("X authorization failed ({err_code}).")
                }
            });
        return Redirect::to(&build_frontend_x_redirect(
            &state.frontend_url,
            "import",
            Some(&message),
            false,
        ))
        .into_response();
    }

    let (Some(code), Some(oauth_state)) = (query.code, query.state) else {
        return Redirect::to(&build_frontend_x_redirect(
            &state.frontend_url,
            "import",
            Some("Missing authorization code or state from X."),
            false,
        ))
        .into_response();
    };

    if let Err(error) = x_importer::complete_oauth_callback(
        &state.pool,
        &client,
        &state.x_cipher,
        user.id,
        &code,
        &oauth_state,
    )
    .await
    {
        tracing::warn!(user_id = user.id, error = %error, "X OAuth callback failed");
        return Redirect::to(&build_frontend_x_redirect(
            &state.frontend_url,
            "import",
            Some(&error.to_string()),
            false,
        ))
        .into_response();
    }

    // Spawn the initial full bookmark import asynchronously so the OAuth callback returns promptly
    // and the UI can display live sync progress via `/api/v1/integrations/x/status`.
    let pool = state.pool.clone();
    let cipher = state.x_cipher.clone();
    let user_id = user.id;
    tokio::spawn(async move {
        if let Err(error) =
            x_importer::sync_user_bookmarks(&pool, &client, &cipher, user_id, SyncTrigger::Initial)
                .await
        {
            tracing::warn!(user_id, error = %error, "Initial X bookmark sync failed");
        }
    });

    Redirect::to(&build_frontend_x_redirect(
        &state.frontend_url,
        "x",
        None,
        true,
    ))
    .into_response()
}

/// Triggers a manual incremental X bookmark sync (rate-limited to once every 24 hours).
async fn sync_x_now(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<XSyncResponse>), ApiError> {
    let client = state.x_client.as_ref().ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "X integration is not configured on this server.",
        )
    })?;

    let outcome = x_importer::sync_user_bookmarks(
        &state.pool,
        client,
        &state.x_cipher,
        user.id,
        SyncTrigger::Manual,
    )
    .await?;

    Ok((
        no_store_headers(),
        Json(XSyncResponse {
            batch_id: outcome.batch_id,
            status: "completed",
            fetched_items: outcome.fetched_items,
            new_items: outcome.new_items,
            imported_collections: outcome.imported_collections,
        }),
    ))
}

/// Disconnects the user's X account while retaining already-imported bookmarks locally.
async fn disconnect_x(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let disconnected = x_importer::disconnect_x(&state.pool, user.id)
        .await
        .map_err(|error| {
            tracing::error!(user_id = user.id, error = %error, "Failed to disconnect X account");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not disconnect X account",
            )
        })?;
    Ok((no_store_headers(), Json(json!({ "disconnected": disconnected }))))
}

fn build_frontend_x_redirect(
    frontend_url: &str,
    view: &str,
    error_message: Option<&str>,
    connected: bool,
) -> String {
    let base = format!("{}/library", frontend_url.trim_end_matches('/'));
    let mut url = Url::parse(&base).unwrap_or_else(|_| {
        Url::parse(&format!("{DEFAULT_FRONTEND_URL}/library")).expect("valid default URL")
    });
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("view", view);
        if view == "import" {
            pairs.append_pair("platform", "x");
        }
        if connected {
            pairs.append_pair("x_connected", "1");
        }
        if let Some(error) = error_message {
            pairs.append_pair("x_error", error);
        }
    }
    url.to_string()
}

/// Prevents intermediaries and browsers from serving stale counts after collection mutations.
fn no_store_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    headers
}

/// Returns the signed-in user's account profile and library counts.
async fn get_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<AccountOverviewResponse>), ApiError> {
    let overview = account::get_account_overview(&state.pool, user.id).await?;
    Ok((no_store_headers(), Json(overview)))
}

/// Updates the signed-in user's display name.
async fn update_account_profile(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<UpdateProfilePayload>,
) -> Result<(HeaderMap, Json<UpdateProfileResponse>), ApiError> {
    let updated =
        account::update_profile_name(&state.pool, user.id, payload.name.as_deref()).await?;
    Ok((no_store_headers(), Json(UpdateProfileResponse { user: updated })))
}

/// Permanently deletes the signed-in user's account, cascading all library data and clearing the session cookie.
async fn delete_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<DeleteAccountPayload>,
) -> Result<(HeaderMap, Json<DeleteAccountResponse>), ApiError> {
    account::delete_user_account(&state.pool, user.id, &payload).await?;
    Ok((
        account::clear_session_cookie_headers(state.auth_cookie_secure),
        Json(DeleteAccountResponse { deleted: true }),
    ))
}

/// Builds the full Axum router with `rs-auth` routes mounted at `/api/v1/auth` and all library
/// endpoints protected by `require_auth`.
fn build_app(
    app_state: AppState,
    auth_state: PgAuthState,
    max_import_body_bytes: usize,
) -> Router {
    let app_state = Arc::new(app_state);

    let auth_routes = auth_router(auth_state.clone())
        .route("/resend-verification", post(auth::resend_verification))
        .route("/forgot-password", post(auth::forgot_password))
        .with_state(auth_state.clone());

    let protected_api = Router::new()
        .route("/account", get(get_account).delete(delete_account))
        .route("/account/profile", patch(update_account_profile))
        .route("/imports/instagram", post(import_instagram))
        .route("/imports/{id}", get(get_batch))
        .route("/integrations/x/status", get(get_x_status))
        .route("/integrations/x/connect", post(connect_x))
        .route("/integrations/x/callback", get(x_oauth_callback))
        .route("/integrations/x/sync", post(sync_x_now))
        .route("/integrations/x/disconnect", delete(disconnect_x))
        .route("/collections", get(get_collections).post(create_collection))
        .route(
            "/collections/{id}",
            patch(rename_collection).delete(delete_collection),
        )
        .route(
            "/collections/{id}/items",
            get(get_collection_items).post(move_collection_items),
        )
        .route(
            "/collections/{id}/items/{item_id}",
            delete(undo_collection_item),
        )
        .route("/items/{item_id}/move", post(reassign_item))
        .layer(middleware::from_fn_with_state(auth_state, require_auth))
        .with_state(app_state);

    Router::new()
        .route("/", get(home::homepage))
        .nest("/api/v1/auth", auth_routes)
        .nest("/api/v1", protected_api)
        .layer(middleware::from_fn(logging::log_http_request))
        .layer(DefaultBodyLimit::max(max_import_body_bytes))
}

#[tokio::main]
/// Loads configuration, connects to PostgreSQL, starts background sync workers, and serves the API.
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    logging::init();

    let config = AppConfig::from_env()?;
    let pool = db::create_pool(&config.database_url).await?;
    tracing::info!("Connected to PostgreSQL database");
    db::migrate(&pool).await?;
    tracing::info!("Applied database migrations");

    let x_cipher = TokenCipher::from_secret(&config.auth_secret);
    let x_client = match config.x_oauth.clone() {
        Some(x_config) => {
            let client = XApiClient::new(x_config)?;
            x_importer::spawn_x_sync_worker(pool.clone(), client.clone(), x_cipher.clone());
            Some(client)
        }
        None => {
            tracing::info!("X OAuth credentials not set; X bookmark sync endpoints disabled");
            None
        }
    };

    let auth_state = auth::build_auth_state(pool.clone(), &config)?;
    let email_provider = auth_state.service.email.provider_name();
    let app_state = AppState {
        pool,
        frontend_url: config.frontend_url.clone(),
        auth_cookie_secure: config.auth_cookie_secure,
        x_client: x_client.clone(),
        x_cipher,
    };
    let app = build_app(app_state, auth_state, config.max_import_body_bytes);

    let address = SocketAddr::from(([0, 0, 0, 0], config.port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(
        %address,
        max_import_body_mb = config.max_import_body_bytes / (1024 * 1024),
        cookie_secure = config.auth_cookie_secure,
        email_provider,
        email_verification_required = config.auth_require_email_verification,
        x_integration_enabled = x_client.is_some(),
        "Saves Central backend listening"
    );
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod postgres_integration_tests {
    use super::*;
    use rs_auth::types::{NewUser, PublicUser};
    use sqlx::{Executor, postgres::PgPoolOptions};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const TEST_AUTH_SECRET: &str = "test-secret-key-at-least-32-bytes-long-for-rs-auth-tests";

    async fn create_isolated_schema_pool(database_url: &str, schema: &str) -> PgPool {
        let admin_pool = db::create_pool(database_url)
            .await
            .expect("connect to postgres");
        sqlx::query(&format!("CREATE SCHEMA \"{schema}\""))
            .execute(&admin_pool)
            .await
            .expect("create temporary verification schema");
        admin_pool.close().await;

        let search_path_sql = format!("SET search_path TO \"{schema}\"");
        PgPoolOptions::new()
            .max_connections(5)
            .after_connect(move |conn, _meta| {
                let sql = search_path_sql.clone();
                Box::pin(async move {
                    conn.execute(sql.as_str()).await?;
                    Ok(())
                })
            })
            .connect(database_url)
            .await
            .expect("connect to isolated schema pool")
    }

    async fn drop_isolated_schema(database_url: &str, schema: &str) {
        if let Ok(admin_pool) = db::create_pool(database_url).await {
            let _ = sqlx::query(&format!("DROP SCHEMA IF EXISTS \"{schema}\" CASCADE"))
                .execute(&admin_pool)
                .await;
            admin_pool.close().await;
        }
    }

    async fn signup_test_user(auth_state: &PgAuthState, email: &str, name: &str) -> CurrentUser {
        let signup = auth_state
            .service
            .signup(
                NewUser {
                    email: email.to_owned(),
                    name: Some(name.to_owned()),
                    password: "password123".to_owned(),
                },
                None,
                None,
            )
            .await
            .expect("signup test user");
        CurrentUser {
            user: PublicUser::from(signup.user),
            session: signup.session.expect("auto sign-in session expected"),
        }
    }

    async fn send_http_request(
        addr: SocketAddr,
        method: &str,
        path: &str,
        cookie: Option<&str>,
        json_body: Option<&str>,
    ) -> (u16, Vec<(String, String)>, String) {
        let mut stream = tokio::net::TcpStream::connect(addr)
            .await
            .expect("connect to test server");
        let body = json_body.unwrap_or("");
        let mut request = format!(
            "{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
        );
        if let Some(cookie) = cookie {
            request.push_str(&format!("Cookie: {cookie}\r\n"));
        }
        if json_body.is_some() {
            request.push_str("Content-Type: application/json\r\n");
            request.push_str(&format!("Content-Length: {}\r\n", body.len()));
        }
        request.push_str("\r\n");
        request.push_str(body);

        stream
            .write_all(request.as_bytes())
            .await
            .expect("write http request");

        let mut raw = Vec::new();
        stream
            .read_to_end(&mut raw)
            .await
            .expect("read http response");
        let response = String::from_utf8(raw).expect("utf8 http response");
        let (head, body_part) = response
            .split_once("\r\n\r\n")
            .expect("http header/body separator");
        let mut lines = head.lines();
        let status_line = lines.next().expect("status line");
        let status: u16 = status_line
            .split_whitespace()
            .nth(1)
            .expect("status code")
            .parse()
            .expect("numeric status code");
        let headers = lines
            .filter_map(|line| {
                line.split_once(':')
                    .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
            })
            .collect();
        (status, headers, body_part.to_owned())
    }

    #[tokio::test]
    #[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
    async fn verifies_full_collection_lifecycle_and_user_isolation_on_live_postgres() {
        dotenvy::dotenv().ok();
        logging::init();
        let database_url =
            std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
        let schema = format!("verify_tmp_{}", Uuid::new_v4().simple());
        let pool = create_isolated_schema_pool(&database_url, &schema).await;

        let outcome = tokio::spawn({
            let pool = pool.clone();
            async move {
                db::migrate(&pool).await.expect("apply migrations");
                let auth_state = auth::build_auth_state_from_parts(
                    pool.clone(),
                    TEST_AUTH_SECRET.to_owned(),
                    false,
                    false,
                    email::AppEmailSender::Log {
                        frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                    },
                );
                let app_state = AppState {
                    pool: pool.clone(),
                    frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                    auth_cookie_secure: false,
                    x_client: None,
                    x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                };
                let state = Arc::new(app_state.clone());

                // 0. Verify end-to-end HTTP auth cookie flow on the real Axum router.
                let app = build_app(
                    app_state,
                    auth_state.clone(),
                    config::DEFAULT_MAX_IMPORT_BODY_BYTES,
                );
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("bind ephemeral test listener");
                let addr = listener.local_addr().expect("listener local addr");
                let server = tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });

                let (status, _, _) =
                    send_http_request(addr, "GET", "/api/v1/collections", None, None).await;
                assert_eq!(status, 401, "unauthenticated request must return 401");

                let signup_payload = json!({
                    "email": "http-user@example.com",
                    "password": "password123",
                    "name": "HTTP User"
                })
                .to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/signup",
                    None,
                    Some(&signup_payload),
                )
                .await;
                assert_eq!(status, 201);
                let set_cookie = headers
                    .iter()
                    .find(|(k, _)| k == "set-cookie")
                    .map(|(_, v)| v.split(';').next().unwrap().to_owned())
                    .expect("signup must set signed session cookie");

                let (status, _, _) = send_http_request(
                    addr,
                    "GET",
                    "/api/v1/auth/session",
                    Some(&set_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 200);

                let (status, _, body) = send_http_request(
                    addr,
                    "GET",
                    "/api/v1/collections",
                    Some(&set_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(body.trim(), "[]");

                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/logout",
                    Some(&set_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 200);

                let (status, _, _) = send_http_request(
                    addr,
                    "GET",
                    "/api/v1/collections",
                    Some(&set_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 401, "revoked session cookie must return 401");

                let login_payload = json!({
                    "email": "http-user@example.com",
                    "password": "password123"
                })
                .to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/login",
                    None,
                    Some(&login_payload),
                )
                .await;
                assert_eq!(status, 200);
                assert!(headers.iter().any(|(k, _)| k == "set-cookie"));

                server.abort();

                let alice = signup_test_user(&auth_state, "alice@example.com", "Alice").await;
                let bob = signup_test_user(&auth_state, "bob@example.com", "Bob").await;

                // 1. Initial Instagram import for Alice: 1 exported collection ("Design") + 3 unassigned ("Other") posts.
                let batch_id = create_batch(&pool, alice.user.id)
                    .await
                    .expect("create batch");
                let posts = json!([
                    {
                        "timestamp": 1700000100,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"},
                            {"label": "Caption", "value": "Grid typography tips"},
                            {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "designer"}]}]}
                        ]
                    },
                    {
                        "timestamp": 1700000400,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER1/"},
                            {"label": "Caption", "value": "Kyoto ramen guide"},
                            {"title": "Hashtags", "dict": [{"dict": [{"label": "Name", "value": "japan"}]}]},
                            {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "foodie"}]}]}
                        ]
                    },
                    {
                        "timestamp": 1700000300,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER2/"},
                            {"label": "Caption", "value": "Minimalist desk tour"},
                            {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "setup"}]}]}
                        ]
                    },
                    {
                        "timestamp": 1700000200,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER3/"},
                            {"label": "Caption", "value": "Osaka street photography"},
                            {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "lens"}]}]}
                        ]
                    }
                ]);
                let collections = json!([
                    {
                        "timestamp": 1700000100,
                        "label_values": [
                            {"label": "Name", "value": "Design"},
                            {"label": "Type", "value": "Default"},
                            {"label": "Privacy", "value": "Private"},
                            {"title": "Media", "dict": [
                                {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}]}
                            ]}
                        ]
                    }
                ]);
                let parsed = platforms::instagram::model::parse(posts, collections)
                    .expect("parse initial export");
                platforms::instagram::importer::persist(&pool, alice.user.id, batch_id, parsed)
                    .await
                    .expect("persist initial export");

                // 2. Verify Alice's collections list includes Design (import) and Other (virtual, count 3).
                let (_, Json(list)) = get_collections(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("list collections");
                assert_eq!(list.len(), 2);
                let design = list.iter().find(|c| c.name == "Design").unwrap();
                assert_eq!(design.source, "import");
                assert_eq!(design.imported_item_count, 1);
                assert_eq!(design.manual_item_count, 0);
                let design_id = Uuid::parse_str(&design.id).unwrap();

                let other = list.iter().find(|c| c.id == "other").unwrap();
                assert_eq!(other.source, "virtual");
                assert_eq!(other.item_count, 3);

                // Verify strict user isolation: Bob sees zero collections and cannot access Alice's batch or collection.
                let (_, Json(bob_list)) = get_collections(
                    State(state.clone()),
                    bob.clone(),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("list bob collections");
                assert!(bob_list.is_empty(), "Bob must not see Alice's collections");

                let err = get_batch(State(state.clone()), bob.clone(), Path(batch_id))
                    .await
                    .err()
                    .expect("Bob must not read Alice's import batch");
                assert_eq!(err.status, StatusCode::NOT_FOUND);

                let err = get_collection_items(
                    State(state.clone()),
                    bob.clone(),
                    Path(design.id.clone()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: Some(1),
                        per_page: Some(20),
                        cursor: None,
                        source: None,
                        q: None,
                    }),
                )
                .await
                .err()
                .expect("Bob must not read Alice's collection");
                assert_eq!(err.status, StatusCode::NOT_FOUND);

                // Bob can create his own "Design" collection without colliding with Alice's.
                let (bob_status, Json(bob_design)) = create_collection(
                    State(state.clone()),
                    bob.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Design".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .expect("Bob can create identically named collection");
                assert_eq!(bob_status, StatusCode::CREATED);
                assert_ne!(bob_design.id, design.id);

                // 3. Verify exported collection & "other" cannot be renamed or deleted.
                let err = rename_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path(design.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Renamed".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .err()
                .expect("exported rename must fail");
                assert_eq!(err.status, StatusCode::FORBIDDEN);

                let err = delete_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path(design.id.clone()),
                    Query(PlatformQuery::default()),
                )
                .await
                .err()
                .expect("exported delete must fail");
                assert_eq!(err.status, StatusCode::FORBIDDEN);

                let err = delete_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path("other".to_owned()),
                    Query(PlatformQuery::default()),
                )
                .await
                .err()
                .expect("other delete must fail");
                assert_eq!(err.status, StatusCode::FORBIDDEN);

                // 4. Verify emoji, reserved, and near-duplicate name checks.
                let err = create_collection(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Travel ✈️".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .err()
                .expect("emoji name must fail");
                assert_eq!(err.status, StatusCode::BAD_REQUEST);

                let err = create_collection(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Others".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .err()
                .expect("reserved name must fail");
                assert_eq!(err.status, StatusCode::BAD_REQUEST);

                let err = create_collection(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Desgin".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .err()
                .expect("near-duplicate name must fail");
                assert_eq!(err.status, StatusCode::CONFLICT);
                assert_eq!(err.conflicting_collection.as_deref(), Some("Design"));

                // 5. Create, rename, and rename back a manual collection ("Travel").
                let (status, Json(created)) = create_collection(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "  Travel  ".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .expect("create manual collection");
                assert_eq!(status, StatusCode::CREATED);
                assert_eq!(created.name, "Travel");
                assert_eq!(created.source, "manual");
                let travel_id = Uuid::parse_str(&created.id).unwrap();

                // Bob cannot rename or delete Alice's manual collection.
                let err = rename_collection(
                    State(state.clone()),
                    bob.clone(),
                    Path(created.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Hijacked".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .err()
                .expect("Bob must not rename Alice's collection");
                assert_eq!(err.status, StatusCode::NOT_FOUND);

                let Json(renamed) = rename_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path(created.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Trips".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .expect("rename manual collection");
                assert_eq!(renamed.name, "Trips");

                let Json(renamed_back) = rename_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path(created.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Travel".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .expect("rename back to Travel");
                assert_eq!(renamed_back.name, "Travel");

                // 6. Search & keyset cursor pagination on "other" while moving items out.
                let (_, Json(search_res)) = get_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path("other".to_owned()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: Some(1),
                        per_page: Some(20),
                        cursor: None,
                        source: None,
                        q: Some("japan".to_owned()),
                    }),
                )
                .await
                .expect("search other by hashtag");
                assert_eq!(search_res.items.len(), 1);
                let other1_id = search_res.items[0].id;

                // Bob cannot move Alice's unassigned item into Bob's collection.
                let err = move_collection_items(
                    State(state.clone()),
                    bob.clone(),
                    Path(bob_design.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(MoveItemsPayload {
                        item_ids: vec![other1_id],
                    }),
                )
                .await
                .err()
                .expect("Bob must not move Alice's items");
                assert_eq!(err.status, StatusCode::NOT_FOUND);

                let (_, Json(first_cursor_page)) = get_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path("other".to_owned()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: Some(1),
                        per_page: Some(1),
                        cursor: None,
                        source: None,
                        q: None,
                    }),
                )
                .await
                .expect("fetch first cursor page of other");
                assert_eq!(first_cursor_page.items.len(), 1);
                assert_eq!(first_cursor_page.items[0].id, other1_id);
                assert!(first_cursor_page.pagination.has_more);
                let cursor_after_first = first_cursor_page
                    .pagination
                    .next_cursor
                    .clone()
                    .expect("next_cursor expected");

                // Move item #1 out of "Other" into "Travel", then advance using the saved cursor.
                let Json(moved_one) = move_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(travel_id.to_string()),
                    Query(PlatformQuery::default()),
                    Json(MoveItemsPayload {
                        item_ids: vec![other1_id],
                    }),
                )
                .await
                .expect("move first other item to Travel");
                assert_eq!(moved_one.moved_count, 1);

                // Moving the same item again must conflict (it is no longer in "Other").
                let err = move_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(design_id.to_string()),
                    Query(PlatformQuery::default()),
                    Json(MoveItemsPayload {
                        item_ids: vec![other1_id],
                    }),
                )
                .await
                .err()
                .expect("already-assigned move must fail");
                assert_eq!(err.status, StatusCode::CONFLICT);

                // Fetch remaining 2 items via cursor — verifies zero skipped items after moving #1.
                let (_, Json(next_cursor_page)) = get_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path("other".to_owned()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: None,
                        per_page: Some(10),
                        cursor: Some(cursor_after_first),
                        source: None,
                        q: None,
                    }),
                )
                .await
                .expect("fetch cursor page after move");
                assert_eq!(next_cursor_page.items.len(), 2);
                assert!(!next_cursor_page.pagination.has_more);
                let other2_id = next_cursor_page.items[0].id;
                let other3_id = next_cursor_page.items[1].id;

                // 7. Bulk-move remaining 2 items into exported "Design" -> "Other" disappears from list!
                let Json(bulk_moved) = move_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(design_id.to_string()),
                    Query(PlatformQuery::default()),
                    Json(MoveItemsPayload {
                        item_ids: vec![other2_id, other3_id],
                    }),
                )
                .await
                .expect("bulk move into Design");
                assert_eq!(bulk_moved.moved_count, 2);

                let (_, Json(list_after_empty_other)) = get_collections(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("list collections when other is empty");
                assert!(
                    list_after_empty_other.iter().all(|c| c.id != "other"),
                    "Other must be hidden when empty"
                );
                let design_merged = list_after_empty_other
                    .iter()
                    .find(|c| c.id == design_id.to_string())
                    .unwrap();
                assert_eq!(design_merged.imported_item_count, 1);
                assert_eq!(design_merged.manual_item_count, 2);

                // 8. Branch filtering & undo/reassign rules on Design.
                let (_, Json(design_import_branch)) = get_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(design_id.to_string()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: Some(1),
                        per_page: Some(20),
                        cursor: None,
                        source: Some("import".to_owned()),
                        q: None,
                    }),
                )
                .await
                .expect("fetch import branch");
                assert_eq!(design_import_branch.items.len(), 1);
                assert_eq!(
                    design_import_branch.items[0].membership_source.as_deref(),
                    Some("import")
                );
                let design_imported_item_id = design_import_branch.items[0].id;

                let (_, Json(design_manual_branch)) = get_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(design_id.to_string()),
                    Query(CollectionItemsQuery {
                        platform: None,
                        page: Some(1),
                        per_page: Some(20),
                        cursor: None,
                        source: Some("manual".to_owned()),
                        q: None,
                    }),
                )
                .await
                .expect("fetch manual branch");
                assert_eq!(design_manual_branch.items.len(), 2);

                // Cannot undo imported item.
                let err = undo_collection_item(
                    State(state.clone()),
                    alice.clone(),
                    Path((design_id.to_string(), design_imported_item_id)),
                    Query(PlatformQuery::default()),
                )
                .await
                .err()
                .expect("undo imported item must fail");
                assert_eq!(err.status, StatusCode::FORBIDDEN);

                // Undo one manual item -> "Other" reappears with count 1.
                let Json(undone) = undo_collection_item(
                    State(state.clone()),
                    alice.clone(),
                    Path((design_id.to_string(), other2_id)),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("undo manual move");
                assert!(undone.undone);

                let (_, Json(list_other_back)) = get_collections(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("list after undo");
                let other_back = list_other_back.iter().find(|c| c.id == "other").unwrap();
                assert_eq!(other_back.item_count, 1);

                // Reassign the other manual item from Design -> Travel.
                let Json(reassigned) = reassign_item(
                    State(state.clone()),
                    alice.clone(),
                    Path(other3_id),
                    Query(PlatformQuery::default()),
                    Json(ReassignItemPayload {
                        from_collection_id: design_id,
                        to_collection_id: travel_id,
                    }),
                )
                .await
                .expect("reassign manual item");
                assert_eq!(reassigned.to_collection_id, travel_id);

                // 9. Re-import: "Design" renamed to "Inspiration" on IG, and "Travel" now exists on IG too!
                let batch2_id = create_batch(&pool, alice.user.id)
                    .await
                    .expect("create batch 2");
                let posts2 = json!([
                    {
                        "timestamp": 1700000100,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}
                        ]
                    },
                    {
                        "timestamp": 1700000400,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER1/"}
                        ]
                    },
                    {
                        "timestamp": 1700000300,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER2/"}
                        ]
                    },
                    {
                        "timestamp": 1700000200,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/OTHER3/"}
                        ]
                    },
                    {
                        "timestamp": 1700000500,
                        "label_values": [
                            {"label": "URL", "value": "https://www.instagram.com/reel/TRAVEL_IG/"}
                        ]
                    }
                ]);
                let collections2 = json!([
                    {
                        "timestamp": 1700000500,
                        "label_values": [
                            {"label": "Name", "value": "Inspiration"},
                            {"title": "Media", "dict": [
                                {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}]}
                            ]}
                        ]
                    },
                    {
                        "timestamp": 1700000500,
                        "label_values": [
                            {"label": "Name", "value": "Travel"},
                            {"title": "Media", "dict": [
                                {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/TRAVEL_IG/"}]}
                            ]}
                        ]
                    }
                ]);
                let parsed2 = platforms::instagram::model::parse(posts2, collections2)
                    .expect("parse re-import");
                platforms::instagram::importer::persist(&pool, alice.user.id, batch2_id, parsed2)
                    .await
                    .expect("persist re-import");

                let (_, Json(list_after_reimport)) = get_collections(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("list after re-import");
                // Old "Design" had 0 manual items left -> pruned. "Inspiration" created.
                assert!(list_after_reimport.iter().all(|c| c.name != "Design"));
                assert!(list_after_reimport.iter().any(|c| c.name == "Inspiration"));
                // "Travel" merged into the same ID, promoted to import, with 1 imported + 2 manual items!
                let merged_travel = list_after_reimport
                    .iter()
                    .find(|c| c.name == "Travel")
                    .expect("merged Travel collection");
                assert_eq!(merged_travel.id, travel_id.to_string());
                assert_eq!(merged_travel.source, "import");
                assert_eq!(merged_travel.imported_item_count, 1);
                assert_eq!(merged_travel.manual_item_count, 2);

                // 10. Create a new manual collection, move OTHER2 into it, then delete it -> returns to Other!
                let (_, Json(temp_cat)) = create_collection(
                    State(state.clone()),
                    alice.clone(),
                    Query(PlatformQuery::default()),
                    Json(CollectionNamePayload {
                        name: "Temporary".to_owned(),
                        platform: None,
                    }),
                )
                .await
                .expect("create temporary manual collection");
                let Json(moved_temp) = move_collection_items(
                    State(state.clone()),
                    alice.clone(),
                    Path(temp_cat.id.clone()),
                    Query(PlatformQuery::default()),
                    Json(MoveItemsPayload {
                        item_ids: vec![other2_id],
                    }),
                )
                .await
                .expect("move OTHER2 to Temporary");
                assert_eq!(moved_temp.moved_count, 1);

                let Json(deleted) = delete_collection(
                    State(state.clone()),
                    alice.clone(),
                    Path(temp_cat.id),
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("delete temporary manual collection");
                assert_eq!(deleted.returned_to_other_count, 1);

                let (_, Json(final_list)) = get_collections(
                    State(state.clone()),
                    alice,
                    Query(PlatformQuery::default()),
                )
                .await
                .expect("final list");
                let final_other = final_list.iter().find(|c| c.id == "other").unwrap();
                assert_eq!(final_other.item_count, 1);
            }
        })
        .await;

        pool.close().await;
        drop_isolated_schema(&database_url, &schema).await;

        if let Err(join_err) = outcome {
            std::panic::resume_unwind(join_err.into_panic());
        }
    }

    #[tokio::test]
    #[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
    async fn verifies_email_verification_and_resend_flow_on_live_postgres() {
        use std::sync::Mutex;

        dotenvy::dotenv().ok();
        let database_url =
            std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
        let schema = format!("verify_email_tmp_{}", Uuid::new_v4().simple());
        let pool = create_isolated_schema_pool(&database_url, &schema).await;

        let outcome = tokio::spawn({
            let pool = pool.clone();
            async move {
                db::migrate(&pool).await.expect("apply migrations");

                // Spin up a local mock Resend endpoint to capture issued verification URLs.
                let captured_emails: Arc<Mutex<Vec<serde_json::Value>>> =
                    Arc::new(Mutex::new(Vec::new()));
                let mock_resend = Router::new()
                    .route(
                        "/emails",
                        post({
                            let captured_emails = captured_emails.clone();
                            move |Json(body): Json<serde_json::Value>| {
                                let captured_emails = captured_emails.clone();
                                async move {
                                    captured_emails.lock().unwrap().push(body);
                                    (StatusCode::OK, Json(json!({ "id": "re_live_test" })))
                                }
                            }
                        }),
                    );
                let resend_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("bind mock Resend listener");
                let resend_addr = resend_listener.local_addr().expect("mock Resend addr");
                let resend_server = tokio::spawn(async move {
                    let _ = axum::serve(resend_listener, mock_resend).await;
                });

                let email_sender = email::AppEmailSender::Resend(
                    email::ResendEmailSender::new_for_test(
                        config::ResendConfig {
                            api_key: "re_test_key".to_owned(),
                            from: config::DEFAULT_RESEND_FROM_EMAIL.to_owned(),
                            api_base_url: format!("http://{resend_addr}"),
                        },
                        DEFAULT_FRONTEND_URL.to_owned(),
                    ),
                );
                let auth_state = auth::build_auth_state_from_parts(
                    pool.clone(),
                    TEST_AUTH_SECRET.to_owned(),
                    false,
                    true,
                    email_sender,
                );
                let app_state = AppState {
                    pool: pool.clone(),
                    frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                    auth_cookie_secure: false,
                    x_client: None,
                    x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                };
                let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("bind test app listener");
                let addr = listener.local_addr().expect("app addr");
                let app_server = tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });

                let extract_token = |index: usize| -> String {
                    let emails = captured_emails.lock().unwrap();
                    let text = emails[index]["text"].as_str().expect("email text body");
                    let marker = "http://localhost:3000/verify-email?token=";
                    let start = text.find(marker).expect("verify link in email") + marker.len();
                    text[start..]
                        .chars()
                        .take_while(|ch| !ch.is_whitespace())
                        .collect()
                };

                // 1. Signup requires verification: 201 Created, no session cookie, 1 email sent.
                let signup_payload = json!({
                    "email": "verify-user@example.com",
                    "password": "password123",
                    "name": "Verify User"
                })
                .to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/signup",
                    None,
                    Some(&signup_payload),
                )
                .await;
                assert_eq!(status, 201);
                assert!(
                    !headers.iter().any(|(k, _)| k == "set-cookie"),
                    "unverified signup must not issue a session cookie"
                );
                assert_eq!(captured_emails.lock().unwrap().len(), 1);
                let first_token = extract_token(0);

                // 2. Login before verification is rejected with 403.
                let login_payload = json!({
                    "email": "verify-user@example.com",
                    "password": "password123"
                })
                .to_string();
                let (status, _, body) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/login",
                    None,
                    Some(&login_payload),
                )
                .await;
                assert_eq!(status, 403);
                assert!(body.contains("email not verified"));

                // 3. Unknown email resend returns generic 200 without sending email.
                let unknown_resend = json!({ "email": "nobody@example.com" }).to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/resend-verification",
                    None,
                    Some(&unknown_resend),
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(captured_emails.lock().unwrap().len(), 1);

                // 4. Immediate resend for the newly signed-up user hits 429 cooldown.
                let user_resend = json!({ "email": "verify-user@example.com" }).to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/resend-verification",
                    None,
                    Some(&user_resend),
                )
                .await;
                assert_eq!(status, 429);
                assert!(headers.iter().any(|(k, _)| k == "retry-after"));
                assert_eq!(captured_emails.lock().unwrap().len(), 1);

                // 5. After cooldown expires, resend succeeds and rotates the token.
                sqlx::query(
                    "UPDATE verifications SET created_at = now() - interval '61 seconds' WHERE identifier = $1",
                )
                .bind("email-verify:verify-user@example.com")
                .execute(&pool)
                .await
                .expect("age verification token");

                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/resend-verification",
                    None,
                    Some(&user_resend),
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(captured_emails.lock().unwrap().len(), 2);
                let second_token = extract_token(1);
                assert_ne!(first_token, second_token);

                // 6. Superseded token is rejected; fresh token verifies & auto-signs-in.
                let (status, _, _) = send_http_request(
                    addr,
                    "GET",
                    &format!("/api/v1/auth/verify/{first_token}"),
                    None,
                    None,
                )
                .await;
                assert_eq!(status, 400);

                let (status, headers, _) = send_http_request(
                    addr,
                    "GET",
                    &format!("/api/v1/auth/verify/{second_token}"),
                    None,
                    None,
                )
                .await;
                assert_eq!(status, 200);
                let session_cookie = headers
                    .iter()
                    .find(|(k, _)| k == "set-cookie")
                    .map(|(_, v)| v.split(';').next().unwrap().to_owned())
                    .expect("verify must issue signed session cookie");

                let (status, _, _) = send_http_request(
                    addr,
                    "GET",
                    "/api/v1/auth/session",
                    Some(&session_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 200);

                // 7. Resend after verification returns generic 200 and sends no further email.
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/resend-verification",
                    None,
                    Some(&user_resend),
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(captured_emails.lock().unwrap().len(), 2);

                // 8. Forgot password: unknown email returns generic 200 with no email sent.
                let unknown_forgot = json!({ "email": "nobody@example.com" }).to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/forgot-password",
                    None,
                    Some(&unknown_forgot),
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(captured_emails.lock().unwrap().len(), 2);

                // 9. Forgot password for verified user sends reset link and enforces cooldown.
                let user_forgot = json!({ "email": "verify-user@example.com" }).to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/forgot-password",
                    None,
                    Some(&user_forgot),
                )
                .await;
                assert_eq!(status, 200);
                assert_eq!(captured_emails.lock().unwrap().len(), 3);

                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/forgot-password",
                    None,
                    Some(&user_forgot),
                )
                .await;
                assert_eq!(status, 429);
                assert!(headers.iter().any(|(k, _)| k == "retry-after"));
                assert_eq!(captured_emails.lock().unwrap().len(), 3);

                let reset_token: String = {
                    let emails = captured_emails.lock().unwrap();
                    let text = emails[2]["text"].as_str().expect("reset email text");
                    let marker = "http://localhost:3000/reset-password?token=";
                    let start = text.find(marker).expect("reset link in email") + marker.len();
                    text[start..]
                        .chars()
                        .take_while(|ch| !ch.is_whitespace())
                        .collect()
                };

                // 10. Reset password rejects weak passwords, updates hash, revokes existing sessions,
                // and rejects token reuse.
                let weak_reset = json!({
                    "token": reset_token,
                    "password": "short"
                })
                .to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/reset",
                    None,
                    Some(&weak_reset),
                )
                .await;
                assert_eq!(status, 400);

                let valid_reset = json!({
                    "token": reset_token,
                    "password": "new-secure-password-456"
                })
                .to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/reset",
                    None,
                    Some(&valid_reset),
                )
                .await;
                assert_eq!(status, 200);

                // Reusing the consumed reset token must fail.
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/reset",
                    None,
                    Some(&valid_reset),
                )
                .await;
                assert_eq!(status, 400);

                // Prior session cookie must be revoked after password reset.
                let (status, _, _) = send_http_request(
                    addr,
                    "GET",
                    "/api/v1/auth/session",
                    Some(&session_cookie),
                    None,
                )
                .await;
                assert_eq!(status, 401);

                // Old password fails; new password succeeds.
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/login",
                    None,
                    Some(&login_payload),
                )
                .await;
                assert_eq!(status, 401);

                let new_login_payload = json!({
                    "email": "verify-user@example.com",
                    "password": "new-secure-password-456"
                })
                .to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/login",
                    None,
                    Some(&new_login_payload),
                )
                .await;
                assert_eq!(status, 200);
                assert!(headers.iter().any(|(k, _)| k == "set-cookie"));

                app_server.abort();
                resend_server.abort();
            }
        })
        .await;

        pool.close().await;
        drop_isolated_schema(&database_url, &schema).await;

        if let Err(join_err) = outcome {
            std::panic::resume_unwind(join_err.into_panic());
        }
    }

    #[tokio::test]
    #[ignore = "requires live DATABASE_URL; creates and drops an isolated schema"]
    async fn verifies_account_profile_and_deletion_flow() {
        dotenvy::dotenv().ok();
        let database_url =
            std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
        let schema = format!("verify_acct_{}", Uuid::new_v4().simple());
        let pool = create_isolated_schema_pool(&database_url, &schema).await;

        let outcome = tokio::spawn({
            let pool = pool.clone();
            async move {
                db::migrate(&pool).await.expect("apply migrations");
                let auth_state = auth::build_auth_state_from_parts(
                    pool.clone(),
                    TEST_AUTH_SECRET.to_owned(),
                    false,
                    false,
                    email::AppEmailSender::Log {
                        frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                    },
                );
                let app_state = AppState {
                    pool: pool.clone(),
                    frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                    auth_cookie_secure: false,
                    x_client: None,
                    x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                };
                let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("bind test app listener");
                let addr = listener.local_addr().expect("app addr");
                let app_server = tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });

                // Sign up user and grab session cookie.
                let signup_body = json!({
                    "email": "delete-me@example.com",
                    "password": "password-1234",
                    "name": "Original Name"
                })
                .to_string();
                let (status, headers, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/auth/signup",
                    None,
                    Some(&signup_body),
                )
                .await;
                assert_eq!(status, 201);
                let cookie = headers
                    .iter()
                    .find(|(k, _)| k == "set-cookie")
                    .expect("session cookie")
                    .1
                    .split(';')
                    .next()
                    .unwrap()
                    .to_owned();

                // Create a manual collection so we can verify stats & cascade deletion.
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/collections?platform=instagram",
                    Some(&cookie),
                    Some(r#"{"name":"Travel"}"#),
                )
                .await;
                assert_eq!(status, 201);

                // GET /api/v1/account reflects profile & stats.
                let (status, _, body) =
                    send_http_request(addr, "GET", "/api/v1/account", Some(&cookie), None).await;
                assert_eq!(status, 200);
                let overview: Value = serde_json::from_str(&body).expect("account JSON");
                assert_eq!(overview["user"]["email"], "delete-me@example.com");
                assert_eq!(overview["user"]["name"], "Original Name");
                assert_eq!(overview["has_password"], true);
                assert_eq!(overview["stats"]["instagram_collections"], 1);

                // PATCH /api/v1/account/profile updates name.
                let (status, _, body) = send_http_request(
                    addr,
                    "PATCH",
                    "/api/v1/account/profile",
                    Some(&cookie),
                    Some(r#"{"name":"  Updated   Name  "}"#),
                )
                .await;
                assert_eq!(status, 200);
                let updated: Value = serde_json::from_str(&body).expect("updated JSON");
                assert_eq!(updated["user"]["name"], "Updated Name");

                // DELETE /api/v1/account rejects wrong confirmation and wrong password.
                let (status, _, _) = send_http_request(
                    addr,
                    "DELETE",
                    "/api/v1/account",
                    Some(&cookie),
                    Some(r#"{"password":"password-1234","confirmation":"nope"}"#),
                )
                .await;
                assert_eq!(status, 400);

                let (status, _, _) = send_http_request(
                    addr,
                    "DELETE",
                    "/api/v1/account",
                    Some(&cookie),
                    Some(r#"{"password":"wrong-password","confirmation":"DELETE"}"#),
                )
                .await;
                assert_eq!(status, 401);

                // Valid DELETE succeeds, clears cookie, and cascades all user rows.
                let (status, headers, body) = send_http_request(
                    addr,
                    "DELETE",
                    "/api/v1/account",
                    Some(&cookie),
                    Some(r#"{"password":"password-1234","confirmation":"DELETE"}"#),
                )
                .await;
                assert_eq!(status, 200);
                let deleted: Value = serde_json::from_str(&body).expect("delete JSON");
                assert_eq!(deleted["deleted"], true);
                assert!(headers.iter().any(|(k, v)| {
                    k == "set-cookie" && v.contains("rs_auth_session=;") && v.contains("Max-Age=0")
                }));

                // Subsequent authenticated request fails with 401 and collections are gone.
                let (status, _, _) =
                    send_http_request(addr, "GET", "/api/v1/auth/session", Some(&cookie), None)
                        .await;
                assert_eq!(status, 401);

                let remaining_collections: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM collections")
                    .fetch_one(&pool)
                    .await
                    .expect("count collections");
                assert_eq!(remaining_collections, 0);

                app_server.abort();
            }
        })
        .await;

        pool.close().await;
        drop_isolated_schema(&database_url, &schema).await;

        if let Err(join_err) = outcome {
            std::panic::resume_unwind(join_err.into_panic());
        }
    }

    #[tokio::test]
    #[ignore = "requires live DATABASE_URL; applies migrations to the configured database"]
    async fn verifies_real_database_migration() {
        dotenvy::dotenv().ok();
        let database_url =
            std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
        let pool = db::create_pool(&database_url)
            .await
            .expect("connect to real postgres");
        db::migrate(&pool).await.expect("apply migrations to real db");

        let user_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&pool)
            .await
            .expect("query users table");
        println!("Real DB verified: migrations applied, {user_count} users present");
        pool.close().await;
    }
}
