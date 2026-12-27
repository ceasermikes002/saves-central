//! HTTP endpoints for subscription status, Polar web checkout/portal, provider sync,
//! and Polar / RevenueCat webhook ingestion.

use crate::{
    billing::{
        BillingStatusResponse, CreateCheckoutParams, SyncProviderTarget,
        provider::{CheckoutSessionResult, PortalSessionResult},
    },
    error::ApiError,
    routes::{AppState, no_store_headers},
};
use axum::{
    Json,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use rs_auth::axum::extract::CurrentUser;
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::sync::Arc;

/// Optional JSON body for `POST /api/v1/billing/checkout`.
#[derive(Debug, Default, Deserialize)]
pub(crate) struct CheckoutRequest {
    pub(crate) success_url: Option<String>,
    pub(crate) return_url: Option<String>,
}

/// Optional JSON body for `POST /api/v1/billing/sync`.
#[derive(Debug, Default, Deserialize)]
pub(crate) struct SyncBillingRequest {
    pub(crate) provider: Option<SyncProviderTarget>,
}

/// Returns the signed-in user's plan, subscription metadata, entitlements, and provider flags.
pub(crate) async fn get_billing_status(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<BillingStatusResponse>), ApiError> {
    let status = state.billing.get_status(&state.pool, user.id).await?;
    Ok((no_store_headers(), Json(status)))
}

/// Creates a Polar hosted checkout session for upgrading to Pro.
pub(crate) async fn create_checkout(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    body: Bytes,
) -> Result<(HeaderMap, Json<CheckoutSessionResult>), ApiError> {
    let payload: CheckoutRequest = parse_optional_json(&body)?;
    let session = state
        .billing
        .create_checkout(
            &state.pool,
            CreateCheckoutParams {
                frontend_url: &state.frontend_url,
                user_id: user.id,
                email: &user.email,
                name: user.name.as_deref(),
                success_url: payload.success_url.as_deref(),
                return_url: payload.return_url.as_deref(),
            },
        )
        .await?;
    Ok((no_store_headers(), Json(session)))
}

/// Creates a pre-authenticated Polar Customer Portal session URL for managing a web subscription.
pub(crate) async fn create_portal(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<PortalSessionResult>), ApiError> {
    let portal = state
        .billing
        .create_portal(&state.pool, &state.frontend_url, user.id)
        .await?;
    Ok((no_store_headers(), Json(portal)))
}

/// Reconciles subscription state against configured provider API(s) and returns updated status.
pub(crate) async fn sync_billing(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    body: Bytes,
) -> Result<(HeaderMap, Json<BillingStatusResponse>), ApiError> {
    let payload: SyncBillingRequest = parse_optional_json(&body)?;
    let status = state
        .billing
        .sync_subscriptions(&state.pool, user.id, payload.provider)
        .await?;
    Ok((no_store_headers(), Json(status)))
}

/// Public webhook receiver for Polar Standard Webhooks (`POST /api/v1/webhooks/polar`).
pub(crate) async fn polar_webhook(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    state
        .billing
        .handle_polar_webhook(&state.pool, &headers, &body)
        .await?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "received": true }))))
}

/// Public webhook receiver for RevenueCat events (`POST /api/v1/webhooks/revenuecat`).
pub(crate) async fn revenuecat_webhook(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    state
        .billing
        .handle_revenuecat_webhook(&state.pool, &headers, &body)
        .await?;
    Ok((StatusCode::OK, Json(json!({ "received": true }))))
}

fn parse_optional_json<T: DeserializeOwned + Default>(body: &[u8]) -> Result<T, ApiError> {
    if body.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(T::default());
    }
    serde_json::from_slice(body)
        .map_err(|error| ApiError::new(StatusCode::BAD_REQUEST, format!("Invalid JSON body: {error}")))
}
