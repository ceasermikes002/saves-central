//! Axum router assembly, shared HTTP handler state, and common route helpers.

pub(crate) mod account;
pub(crate) mod billing;
pub(crate) mod collections;
pub(crate) mod imports;
pub(crate) mod items;
pub(crate) mod platform_accounts;
pub(crate) mod x;
pub(crate) mod youtube;

use crate::{
    ai_search::GeminiSearchClient,
    auth::{self, PgAuthState},
    billing::BillingService,
    logging,
    platforms::{
        x::{client::XApiClient, crypto::TokenCipher},
        youtube::client::YouTubeDataApiClient,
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
    pub(crate) x_cipher: TokenCipher,
    pub(crate) youtube_client: Option<YouTubeDataApiClient>,
    pub(crate) ai_search_client: Option<GeminiSearchClient>,
    pub(crate) billing: BillingService,
}

/// Optional platform and account query parameters (defaults to `"instagram"` and the platform's
/// `main` account for backward compatibility).
#[derive(Deserialize, Default)]
pub(crate) struct PlatformQuery {
    pub(crate) platform: Option<String>,
    pub(crate) account_id: Option<uuid::Uuid>,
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

/// Maximum request body size accepted on public billing webhook endpoints (512 KB).
/// Overrides the global 50 MB archive-import body limit so unauthenticated callers cannot send
/// multi-megabyte payloads to webhook handlers.
pub const WEBHOOK_MAX_BODY_BYTES: usize = 512 * 1024;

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

    // Public billing webhooks use a strict 512 KB body cap instead of the 50 MB import limit.
    let webhook_routes = Router::new()
        .route("/webhooks/polar", post(billing::polar_webhook))
        .route("/webhooks/revenuecat", post(billing::revenuecat_webhook))
        .layer(DefaultBodyLimit::max(WEBHOOK_MAX_BODY_BYTES))
        .with_state(app_state.clone());

    // OAuth callbacks and billing webhooks arrive from external services and authenticate via
    // PKCE state rows or cryptographic webhook signatures rather than session cookies.
    let public_api = Router::new()
        .route("/integrations/x/callback", get(x::x_oauth_callback))
        .with_state(app_state.clone())
        .merge(webhook_routes);

    let protected_api = Router::new()
        .route(
            "/account",
            get(account::get_account).delete(account::delete_account),
        )
        .route("/account/profile", patch(account::update_account_profile))
        .route(
            "/platform-accounts",
            get(platform_accounts::list_platform_accounts)
                .post(platform_accounts::create_alt_account),
        )
        .route(
            "/platform-accounts/{id}",
            patch(platform_accounts::rename_platform_account)
                .delete(platform_accounts::delete_platform_account),
        )
        .route("/billing/status", get(billing::get_billing_status))
        .route("/billing/checkout", post(billing::create_checkout))
        .route("/billing/portal", post(billing::create_portal))
        .route("/billing/sync", post(billing::sync_billing))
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
            "/integrations/youtube/status",
            get(youtube::get_youtube_status),
        )
        .route(
            "/integrations/youtube/sync",
            post(youtube::sync_all_youtube_playlists),
        )
        .route(
            "/integrations/youtube/playlists",
            post(youtube::add_youtube_playlist),
        )
        .route(
            "/integrations/youtube/playlists/{id}",
            delete(youtube::remove_youtube_playlist),
        )
        .route(
            "/integrations/youtube/playlists/{id}/sync",
            post(youtube::sync_youtube_playlist),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        config::{DEFAULT_FRONTEND_URL, DEFAULT_MAX_IMPORT_BODY_BYTES},
        email,
    };
    use sqlx::postgres::PgPoolOptions;

    #[tokio::test]
    async fn webhook_routes_enforce_512kb_body_limit() {
        let pool = PgPoolOptions::new()
            .connect_lazy("postgres://postgres:postgres@127.0.0.1:5432/saves_central_test")
            .expect("lazy test pool");
        let auth_state = auth::build_auth_state_from_parts(
            pool.clone(),
            "test-secret-key-at-least-32-bytes-long".to_owned(),
            false,
            false,
            email::AppEmailSender::Log {
                frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
            },
        );
        let app_state = AppState {
            pool,
            frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
            auth_cookie_secure: false,
            x_client: None,
            x_cipher: TokenCipher::from_secret("test-secret-key-at-least-32-bytes-long"),
            youtube_client: None,
            ai_search_client: None,
            billing: BillingService::disabled_for_test(),
        };
        let app = build_app(app_state, auth_state, DEFAULT_MAX_IMPORT_BODY_BYTES);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::new();
        let oversized_body = vec![b'a'; WEBHOOK_MAX_BODY_BYTES + 1024];

        for path in ["/api/v1/webhooks/polar", "/api/v1/webhooks/revenuecat"] {
            let resp = client
                .post(format!("http://{addr}{path}"))
                .body(oversized_body.clone())
                .send()
                .await
                .unwrap();
            assert_eq!(
                resp.status(),
                reqwest::StatusCode::PAYLOAD_TOO_LARGE,
                "expected 413 Payload Too Large on {path}"
            );
        }

        server.abort();
    }
}
