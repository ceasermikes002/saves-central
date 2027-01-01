//! HTTP handlers for listing, creating, renaming, and deleting per-platform social accounts.

use crate::{
    error::ApiError,
    repositories::platform_accounts::{
        self as accounts_repo, DeletePlatformAccountResult, PlatformAccountSummary,
        parse_optional_platform, parse_required_platform,
    },
    routes::{AppState, PlatformQuery, no_store_headers},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use rs_auth::axum::extract::CurrentUser;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

/// Response payload for `GET /api/v1/platform-accounts`.
#[derive(Serialize)]
pub(crate) struct PlatformAccountsListResponse {
    pub(crate) accounts: Vec<PlatformAccountSummary>,
}

/// Request payload for `POST /api/v1/platform-accounts`.
#[derive(Deserialize)]
pub(crate) struct CreateAltAccountPayload {
    pub(crate) platform: String,
    #[serde(default)]
    pub(crate) label: Option<String>,
}

/// Request payload for `PATCH /api/v1/platform-accounts/{id}`.
#[derive(Deserialize)]
pub(crate) struct RenamePlatformAccountPayload {
    pub(crate) label: String,
}

fn parse_account_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw.trim())
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Invalid platform account ID."))
}

/// Lists platform accounts for the signed-in user, optionally filtered by `?platform=`.
pub(crate) async fn list_platform_accounts(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<PlatformAccountsListResponse>), ApiError> {
    let platform = parse_optional_platform(query.platform.as_deref())?;
    let accounts = accounts_repo::list_platform_accounts(&state.pool, user.id, platform).await?;
    Ok((
        no_store_headers(),
        Json(PlatformAccountsListResponse { accounts }),
    ))
}

/// Creates a secondary (`alt`) account on the requested platform.
///
/// Requires an active Pro entitlement (`multi_account`) before creating the account.
pub(crate) async fn create_alt_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<CreateAltAccountPayload>,
) -> Result<(StatusCode, HeaderMap, Json<PlatformAccountSummary>), ApiError> {
    let platform = parse_required_platform(&payload.platform)?;
    state
        .billing
        .require_pro_entitlement(&state.pool, user.id, "multi_account")
        .await?;
    let created = accounts_repo::create_alt_account(
        &state.pool,
        user.id,
        platform,
        payload.label.as_deref(),
    )
    .await?;
    Ok((StatusCode::CREATED, no_store_headers(), Json(created)))
}

/// Renames an existing `main` or `alt` platform account.
///
/// Always permitted even if a Pro subscription has expired so users retain management control
/// over existing accounts.
pub(crate) async fn rename_platform_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
    Json(payload): Json<RenamePlatformAccountPayload>,
) -> Result<(HeaderMap, Json<PlatformAccountSummary>), ApiError> {
    let account_id = parse_account_id(&id)?;
    let updated =
        accounts_repo::rename_platform_account(&state.pool, user.id, account_id, &payload.label)
            .await?;
    Ok((no_store_headers(), Json(updated)))
}

/// Permanently deletes an `alt` platform account and all of its isolated data.
///
/// Always permitted even if a Pro subscription has expired so users can remove old Alt data.
pub(crate) async fn delete_platform_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<String>,
) -> Result<(HeaderMap, Json<DeletePlatformAccountResult>), ApiError> {
    let account_id = parse_account_id(&id)?;
    let result = accounts_repo::delete_alt_account(&state.pool, user.id, account_id).await?;
    Ok((no_store_headers(), Json(result)))
}
