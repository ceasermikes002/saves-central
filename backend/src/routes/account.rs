//! Account overview, profile update, and permanent deletion handlers.

use crate::{
    account::{
        self, AccountOverviewResponse, DeleteAccountPayload, DeleteAccountResponse,
        UpdateProfilePayload, UpdateProfileResponse,
    },
    error::ApiError,
    routes::{AppState, no_store_headers},
};
use axum::{Json, extract::State, http::HeaderMap};
use rs_auth::axum::extract::CurrentUser;
use std::sync::Arc;

/// Returns the signed-in user's account profile and library counts.
pub(crate) async fn get_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<AccountOverviewResponse>), ApiError> {
    let overview = account::get_account_overview(&state.pool, user.id).await?;
    Ok((no_store_headers(), Json(overview)))
}

/// Updates the signed-in user's display name and/or avatar preference.
pub(crate) async fn update_account_profile(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<UpdateProfilePayload>,
) -> Result<(HeaderMap, Json<UpdateProfileResponse>), ApiError> {
    let updated = account::update_profile(&state.pool, user.id, &payload).await?;
    Ok((no_store_headers(), Json(UpdateProfileResponse { user: updated })))
}

/// Permanently deletes the signed-in user's account, cancelling any active Polar subscription
/// first so deleted users are never silently rebilled, then cascading all library data and
/// clearing the session cookie.
pub(crate) async fn delete_account(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<DeleteAccountPayload>,
) -> Result<(HeaderMap, Json<DeleteAccountResponse>), ApiError> {
    account::verify_delete_account_credentials(&state.pool, user.id, &payload).await?;
    state
        .billing
        .cancel_active_polar_subscriptions_for_deletion(&state.pool, user.id)
        .await?;
    account::delete_user_account(&state.pool, user.id, &payload).await?;
    Ok((
        account::clear_session_cookie_headers(state.auth_cookie_secure),
        Json(DeleteAccountResponse { deleted: true }),
    ))
}
