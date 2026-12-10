//! X (Twitter) OAuth 2.0 connection, callback, sync, and disconnect handlers.

use crate::{
    config::{
        DEFAULT_FRONTEND_URL, DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS,
        DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS,
    },
    error::ApiError,
    platforms::x::{
        importer::{self as x_importer, SyncTrigger},
        models::XConnectionStatusResponse,
    },
    routes::{AppState, no_store_headers},
};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
};
use rs_auth::axum::extract::CurrentUser;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use url::Url;
use uuid::Uuid;

/// Query parameters sent by X on OAuth 2.0 callback redirects.
#[derive(Deserialize)]
pub(crate) struct XOAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Response returned when initiating an X OAuth 2.0 connection.
#[derive(Serialize)]
pub(crate) struct XConnectResponse {
    authorize_url: String,
}

/// Response returned after completing a manual X bookmark sync.
#[derive(Serialize)]
pub(crate) struct XSyncResponse {
    batch_id: Uuid,
    status: &'static str,
    fetched_items: usize,
    new_items: usize,
    imported_collections: usize,
}

/// Returns X OAuth connection status, sync cadence windows, and saved bookmark count.
pub(crate) async fn get_x_status(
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
pub(crate) async fn connect_x(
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
pub(crate) async fn x_oauth_callback(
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
pub(crate) async fn sync_x_now(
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
pub(crate) async fn disconnect_x(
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
