//! Axum router assembly, shared HTTP handler state, and common route helpers.

pub(crate) mod account;
pub(crate) mod collections;
pub(crate) mod imports;
pub(crate) mod items;
pub(crate) mod pinterest;
pub(crate) mod x;

use crate::{
    ai_search::GeminiSearchClient,
    auth::{self, PgAuthState},
    logging,
    platforms::{
        pinterest::client::PinterestApiClient,
        x::{client::XApiClient, crypto::TokenCipher},
    },
};
use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    http::{HeaderMap, HeaderValue, header},
    middleware,
    routing::{delete, get, patch, post},
};
use rs_auth::axum::auth_router;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::sync::Arc;

/// Shared application state injected into Axum request handlers.
#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) pool: PgPool,
    pub(crate) frontend_url: String,
    pub(crate) auth_cookie_secure: bool,
    pub(crate) x_client: Option<XApiClient>,
    pub(crate) pinterest_client: Option<PinterestApiClient>,
    pub(crate) x_cipher: TokenCipher,
    pub(crate) ai_search_client: Option<GeminiSearchClient>,
}

/// Optional platform query parameter (defaults to `"instagram"` for backward compatibility).
#[derive(Deserialize, Default)]
pub(crate) struct PlatformQuery {
    pub(crate) platform: Option<String>,
}

/// Prevents intermediaries and browsers from serving stale counts after collection mutations.
pub(crate) fn no_store_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    headers
}

/// Lightweight liveness probe for load balancers and platform health checks.
/// Intentionally avoids querying PostgreSQL so periodic checks do not keep serverless databases awake.
async fn health() -> (HeaderMap, Json<Value>) {
    (no_store_headers(), Json(json!({ "status": "ok" })))
}

/// Builds the full Axum router with `rs-auth` routes mounted at `/api/v1/auth` and all library
/// endpoints protected by `require_auth`.
pub(crate) fn build_app(
    app_state: AppState,
    auth_state: PgAuthState,
    max_import_body_bytes: usize,
) -> Router {
    let app_state = Arc::new(app_state);

    let auth_routes = auth_router(auth_state.clone())
        .route("/resend-verification", post(auth::resend_verification))
        .route("/forgot-password", post(auth::forgot_password))
        .nest("/mobile", auth::mobile_auth_router(auth_state.clone()))
        .with_state(auth_state.clone());

    // OAuth callbacks arrive from external browser/ASWebAuthenticationSession redirects and
    // authenticate via their single-use PKCE `state` row rather than session cookies.
    let public_api = Router::new()
        .route("/integrations/x/callback", get(x::x_oauth_callback))
        .route(
            "/integrations/pinterest/callback",
            get(pinterest::pinterest_oauth_callback),
        )
        .with_state(app_state.clone());

    let protected_api = Router::new()
        .route(
            "/account",
            get(account::get_account).delete(account::delete_account),
        )
        .route("/account/profile", patch(account::update_account_profile))
        .route("/imports/status", get(imports::get_import_status))
        .route("/imports/instagram", post(imports::import_instagram))
        .route("/imports/youtube", post(imports::import_youtube))
        .route("/imports/pinterest", post(imports::import_pinterest))
        .route("/imports/tiktok", post(imports::import_tiktok))
        .route("/imports/{id}", get(imports::get_batch))
        .route("/integrations/x/status", get(x::get_x_status))
        .route("/integrations/x/connect", post(x::connect_x))
        .route("/integrations/x/sync", post(x::sync_x_now))
        .route("/integrations/x/disconnect", delete(x::disconnect_x))
        .route(
            "/integrations/pinterest/status",
            get(pinterest::get_pinterest_status),
        )
        .route(
            "/integrations/pinterest/connect",
            post(pinterest::connect_pinterest),
        )
        .route(
            "/integrations/pinterest/sync",
            post(pinterest::sync_pinterest_now),
        )
        .route(
            "/integrations/pinterest/disconnect",
            delete(pinterest::disconnect_pinterest),
        )
        .route(
            "/collections",
            get(collections::get_collections).post(collections::create_collection),
        )
        .route(
            "/collections/{id}",
            patch(collections::rename_collection).delete(collections::delete_collection),
        )
        .route(
            "/collections/{id}/items",
            get(collections::get_collection_items).post(collections::move_collection_items),
        )
        .route(
            "/collections/{id}/items/{item_id}",
            delete(collections::undo_collection_item),
        )
        .route("/items", get(items::list_items).post(items::create_item))
        .route("/items/ai-search", post(items::ai_search_items))
        .route("/items/{item_id}/move", post(collections::reassign_item))
        .layer(middleware::from_fn_with_state(auth_state, auth::require_auth))
        .with_state(app_state);

    Router::new()
        .route("/health", get(health))
        .nest("/api/v1/auth", auth_routes)
        .nest("/api/v1", public_api.merge(protected_api))
        .layer(middleware::from_fn(logging::log_http_request))
        .layer(DefaultBodyLimit::max(max_import_body_bytes))
}
