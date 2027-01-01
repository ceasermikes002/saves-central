//! Collection browsing, manual collection CRUD, and saved-item organization handlers.

use crate::{
    error::ApiError,
    repositories::{
        collections::{
            self as collections_repo, CollectionItemsParams, CollectionItemsResponse,
            CollectionSummary, DeleteCollectionResult, MoveItemsResult, ReassignItemResult,
            RepoError, UndoItemMoveResult, parse_platform,
        },
        platform_accounts::resolve_platform_account,
    },
    routes::{AppState, PlatformQuery, no_store_headers},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use rs_auth::axum::extract::CurrentUser;
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

/// Query parameters for browsing, filtering, and paginating items in a collection.
#[derive(Deserialize)]
pub(crate) struct CollectionItemsQuery {
    pub(crate) platform: Option<String>,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
    pub(crate) page: Option<i64>,
    pub(crate) per_page: Option<i64>,
    pub(crate) cursor: Option<String>,
    pub(crate) source: Option<String>,
    pub(crate) q: Option<String>,
}

/// Request payload for creating or renaming a manual collection.
#[derive(Deserialize)]
pub(crate) struct CollectionNamePayload {
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) platform: Option<String>,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
}

/// Request payload for moving one or more unassigned (`"Other"`) items into a collection.
#[derive(Deserialize)]
pub(crate) struct MoveItemsPayload {
    pub(crate) item_ids: Vec<Uuid>,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
}

/// Request payload for reassigning a manually-moved item between collections.
#[derive(Deserialize)]
pub(crate) struct ReassignItemPayload {
    pub(crate) from_collection_id: Uuid,
    pub(crate) to_collection_id: Uuid,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
}

/// Lists collections for the requested platform account (defaults to `"instagram"` `main`).
///
/// Always permitted even if Pro has expired so existing `alt` accounts remain readable.
pub(crate) async fn get_collections(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<Vec<CollectionSummary>>), ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let account = resolve_platform_account(&state.pool, user.id, platform, query.account_id).await?;
    let rows =
        collections_repo::list_collections(&state.pool, user.id, platform, account.id).await?;
    Ok((no_store_headers(), Json(rows)))
}

/// Creates a new manual collection for the requested platform account.
///
/// Serializes entitlement checks, Free-tier quota enforcement, and insertion inside a single
/// PostgreSQL transaction protected by a per-user advisory lock so parallel requests cannot race
/// past the Free tier manual collection cap.
pub(crate) async fn create_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<CollectionNamePayload>,
) -> Result<(StatusCode, Json<CollectionSummary>), ApiError> {
    let platform = parse_platform(payload.platform.as_deref().or(query.platform.as_deref()))?;
    let requested_account_id = payload.account_id.or(query.account_id);
    let account =
        resolve_platform_account(&state.pool, user.id, platform, requested_account_id).await?;

    let mut tx = state.pool.begin().await.map_err(RepoError::from)?;
    collections_repo::acquire_manual_collection_quota_lock(&mut tx, user.id).await?;
    // Enforce Alt write entitlement before Free-tier quota so expired-Pro Alt mutations always
    // surface `pro_required (feature: "multi_account")`.
    state
        .billing
        .require_account_write_entitlement_in_tx(&mut tx, user.id, &account.slot)
        .await?;
    state
        .billing
        .check_manual_collection_limit_in_tx(&mut tx, user.id)
        .await?;
    let created = collections_repo::create_manual_collection_in_tx(
        &mut tx,
        user.id,
        platform,
        account.id,
        &payload.name,
    )
    .await?;
    tx.commit().await.map_err(RepoError::from)?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// Renames an existing manual collection within the target platform account.
pub(crate) async fn rename_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<CollectionNamePayload>,
) -> Result<Json<CollectionSummary>, ApiError> {
    let platform = parse_platform(payload.platform.as_deref().or(query.platform.as_deref()))?;
    let requested_account_id = payload.account_id.or(query.account_id);
    let account =
        resolve_platform_account(&state.pool, user.id, platform, requested_account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;
    let updated = collections_repo::rename_manual_collection(
        &state.pool,
        user.id,
        platform,
        account.id,
        &id,
        &payload.name,
    )
    .await?;
    Ok(Json(updated))
}

/// Deletes an existing manual collection, returning orphaned items to `"Other"`.
///
/// Always permitted even if Pro has expired so users can delete collections in existing `alt`
/// accounts.
pub(crate) async fn delete_collection(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
) -> Result<Json<DeleteCollectionResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let account = resolve_platform_account(&state.pool, user.id, platform, query.account_id).await?;
    let result = collections_repo::delete_manual_collection(
        &state.pool,
        user.id,
        platform,
        account.id,
        &id,
    )
    .await?;
    Ok(Json(result))
}

/// Returns a page of saved posts and their metadata for a collection in the target platform
/// account. Always permitted even if Pro has expired.
pub(crate) async fn get_collection_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<CollectionItemsQuery>,
) -> Result<(HeaderMap, Json<CollectionItemsResponse>), ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let account = resolve_platform_account(&state.pool, user.id, platform, query.account_id).await?;
    let response = collections_repo::get_collection_items(
        &state.pool,
        user.id,
        platform,
        account.id,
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

/// Moves one or more unassigned (`"Other"`) posts into a collection within the same platform
/// account.
pub(crate) async fn move_collection_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<MoveItemsPayload>,
) -> Result<Json<MoveItemsResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let requested_account_id = payload.account_id.or(query.account_id);
    let account =
        resolve_platform_account(&state.pool, user.id, platform, requested_account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;
    let result = collections_repo::move_unassigned_items(
        &state.pool,
        user.id,
        platform,
        account.id,
        &id,
        payload.item_ids,
    )
    .await?;
    Ok(Json(result))
}

/// Undoes a manual collection assignment, returning the item to `"Other"` within the same
/// platform account.
pub(crate) async fn undo_collection_item(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path((collection_id, item_id)): Path<(String, Uuid)>,
    Query(query): Query<PlatformQuery>,
) -> Result<Json<UndoItemMoveResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let account = resolve_platform_account(&state.pool, user.id, platform, query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;
    let result = collections_repo::undo_manual_item_move(
        &state.pool,
        user.id,
        platform,
        account.id,
        &collection_id,
        item_id,
    )
    .await?;
    Ok(Json(result))
}

/// Reassigns a manually-moved item to a different collection within the same platform account.
pub(crate) async fn reassign_item(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(item_id): Path<Uuid>,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<ReassignItemPayload>,
) -> Result<Json<ReassignItemResult>, ApiError> {
    let platform = parse_platform(query.platform.as_deref())?;
    let requested_account_id = payload.account_id.or(query.account_id);
    let account =
        resolve_platform_account(&state.pool, user.id, platform, requested_account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;
    let result = collections_repo::reassign_manual_item(
        &state.pool,
        user.id,
        platform,
        account.id,
        item_id,
        payload.from_collection_id,
        payload.to_collection_id,
    )
    .await?;
    Ok(Json(result))
}
