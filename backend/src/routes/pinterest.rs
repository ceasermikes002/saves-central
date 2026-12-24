//! Pinterest OAuth 2.0 connection, callback, sync, and disconnect handlers.

use crate::{
    config::{
        DEFAULT_FRONTEND_URL, DEFAULT_PINTEREST_AUTO_SYNC_INTERVAL_DAYS,
        DEFAULT_PINTEREST_MANUAL_SYNC_COOLDOWN_HOURS,
    },
    error::ApiError,
    platforms::{
        pinterest::{
            oauth::{self as pinterest_oauth, PinterestOAuthTarget},
            oauth_models::PinterestConnectionStatusResponse,
        },
        x::importer::SyncTrigger,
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

/// Query parameters sent by Pinterest on OAuth 2.0 callback redirects.
#[derive(Deserialize)]
pub(crate) struct PinterestOAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Optional request body accepted by `POST /api/v1/integrations/pinterest/connect`.
#[derive(Deserialize, Default)]
pub(crate) struct PinterestConnectRequest {
    client: Option<String>,
    redirect_uri: Option<String>,
}

/// Response returned when initiating a Pinterest OAuth 2.0 connection.
#[derive(Serialize)]
pub(crate) struct PinterestConnectResponse {
    authorize_url: String,
}

/// Response returned after completing a manual Pinterest board/pin sync.
#[derive(Serialize)]
pub(crate) struct PinterestSyncResponse {
    batch_id: Uuid,
    status: &'static str,
    fetched_items: usize,
    imported_collections: usize,
}

/// Returns Pinterest OAuth connection status, sync cadence windows, and saved pin count.
pub(crate) async fn get_pinterest_status(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<PinterestConnectionStatusResponse>), ApiError> {
    let (configured, sandbox, auto_days, manual_hours) = match state.pinterest_client.as_ref() {
        Some(client) => (
            true,
            client.config().use_sandbox,
            client.config().auto_sync_interval_days,
            client.config().manual_sync_cooldown_hours,
        ),
        None => (
            false,
            false,
            DEFAULT_PINTEREST_AUTO_SYNC_INTERVAL_DAYS,
            DEFAULT_PINTEREST_MANUAL_SYNC_COOLDOWN_HOURS,
        ),
    };

    let status = pinterest_oauth::get_connection_status(
        &state.pool,
        user.id,
        configured,
        sandbox,
        auto_days,
        manual_hours,
    )
    .await
    .map_err(|error| {
        tracing::error!(
            user_id = user.id,
            error = %error,
            "Failed to read Pinterest connection status"
        );
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not retrieve Pinterest connection status",
        )
    })?;

    Ok((no_store_headers(), Json(status)))
}

/// Initiates a Pinterest OAuth 2.0 connection flow and returns the Pinterest authorization URL.
pub(crate) async fn connect_pinterest(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    payload: Option<Json<PinterestConnectRequest>>,
) -> Result<Json<PinterestConnectResponse>, ApiError> {
    let client = state.pinterest_client.as_ref().ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Pinterest OAuth is not configured on this server (missing PINTEREST_CLIENT_ID / PINTEREST_CLIENT_SECRET).",
        )
    })?;
    let request = payload.map(|Json(body)| body).unwrap_or_default();
    let target = PinterestOAuthTarget::from_request(
        request.client.as_deref(),
        request.redirect_uri.as_deref(),
    )
    .map_err(|detail| ApiError::new(StatusCode::BAD_REQUEST, detail))?;

    let authorize_url =
        pinterest_oauth::start_oauth_connect(&state.pool, client, user.id, &target).await?;
    Ok(Json(PinterestConnectResponse { authorize_url }))
}

/// Handles Pinterest's OAuth 2.0 callback redirect, stores encrypted tokens, starts an initial
/// board/pin sync in the background, and redirects back to the initiating web or mobile client.
pub(crate) async fn pinterest_oauth_callback(
    State(state): State<Arc<AppState>>,
    Query(query): Query<PinterestOAuthCallbackQuery>,
) -> Response {
    let Some(client) = state.pinterest_client.clone() else {
        let target = resolve_error_target(&state.pool, query.state.as_deref()).await;
        return Redirect::to(&build_pinterest_redirect(
            &state.frontend_url,
            &target,
            "import",
            Some("Pinterest integration is not configured on this server."),
            false,
        ))
        .into_response();
    };

    if let Some(err_code) = query.error {
        let target = resolve_error_target(&state.pool, query.state.as_deref()).await;
        let message = query
            .error_description
            .filter(|desc| !desc.trim().is_empty())
            .unwrap_or_else(|| {
                if err_code == "access_denied" {
                    "Pinterest authorization was cancelled.".to_owned()
                } else {
                    format!("Pinterest authorization failed ({err_code}).")
                }
            });
        return Redirect::to(&build_pinterest_redirect(
            &state.frontend_url,
            &target,
            "import",
            Some(&message),
            false,
        ))
        .into_response();
    }

    let (Some(code), Some(oauth_state)) = (query.code, query.state) else {
        return Redirect::to(&build_pinterest_redirect(
            &state.frontend_url,
            &PinterestOAuthTarget::Web { callback_uri: None },
            "import",
            Some("Missing authorization code or state from Pinterest."),
            false,
        ))
        .into_response();
    };

    let completed = match pinterest_oauth::complete_oauth_callback(
        &state.pool,
        &client,
        &state.x_cipher,
        &oauth_state,
        &code,
    )
    .await
    {
        Ok(completed) => completed,
        Err(error) => {
            tracing::warn!(error = %error, "Pinterest OAuth callback failed");
            return Redirect::to(&build_pinterest_redirect(
                &state.frontend_url,
                &PinterestOAuthTarget::Web { callback_uri: None },
                "import",
                Some(&error.to_string()),
                false,
            ))
            .into_response();
        }
    };

    // Trigger initial board & pin sync immediately in the background so the user lands right
    // inside their Pinterest library while pins stream in.
    let pool = state.pool.clone();
    let cipher = state.x_cipher.clone();
    let user_id = completed.user_id;
    tokio::spawn(async move {
        if let Err(error) = pinterest_oauth::sync_user_pinterest(
            &pool,
            &client,
            &cipher,
            user_id,
            SyncTrigger::Initial,
        )
        .await
        {
            tracing::warn!(user_id, error = %error, "Initial Pinterest sync failed");
        }
    });

    Redirect::to(&build_pinterest_redirect(
        &state.frontend_url,
        &completed.target,
        "pinterest",
        None,
        true,
    ))
    .into_response()
}

/// Triggers an immediate manual Pinterest board/pin sync for the signed-in user.
pub(crate) async fn sync_pinterest_now(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<PinterestSyncResponse>), ApiError> {
    let client = state.pinterest_client.as_ref().ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Pinterest integration is not configured on this server.",
        )
    })?;

    let outcome = pinterest_oauth::sync_user_pinterest(
        &state.pool,
        client,
        &state.x_cipher,
        user.id,
        SyncTrigger::Manual,
    )
    .await?;

    Ok((
        no_store_headers(),
        Json(PinterestSyncResponse {
            batch_id: outcome.batch_id,
            status: "completed",
            fetched_items: outcome.fetched_items,
            imported_collections: outcome.imported_collections,
        }),
    ))
}

/// Disconnects the signed-in user's Pinterest integration while preserving synced pins.
pub(crate) async fn disconnect_pinterest(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    pinterest_oauth::disconnect(&state.pool, user.id)
        .await
        .map_err(|error| {
            tracing::error!(
                user_id = user.id,
                error = %error,
                "Failed to disconnect Pinterest integration"
            );
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not disconnect Pinterest account",
            )
        })?;
    Ok((no_store_headers(), Json(json!({ "disconnected": true }))))
}

async fn resolve_error_target(pool: &sqlx::PgPool, state: Option<&str>) -> PinterestOAuthTarget {
    let Some(state_token) = state.map(str::trim).filter(|value| !value.is_empty()) else {
        return PinterestOAuthTarget::Web { callback_uri: None };
    };
    pinterest_oauth::peek_oauth_state_target(pool, state_token)
        .await
        .unwrap_or(PinterestOAuthTarget::Web { callback_uri: None })
}

fn build_pinterest_redirect(
    frontend_url: &str,
    target: &PinterestOAuthTarget,
    view: &str,
    error_message: Option<&str>,
    connected: bool,
) -> String {
    match target {
        PinterestOAuthTarget::Web { callback_uri } => {
            let web_origin = callback_uri
                .as_deref()
                .and_then(|uri| Url::parse(uri).ok())
                .map(|parsed| parsed.origin().ascii_serialization())
                .unwrap_or_else(|| frontend_url.trim_end_matches('/').to_owned());

            let base = format!("{}/library", web_origin.trim_end_matches('/'));
            let mut url =
                Url::parse(&base).unwrap_or_else(|_| Url::parse(DEFAULT_FRONTEND_URL).unwrap());
            {
                let mut pairs = url.query_pairs_mut();
                pairs.append_pair("view", view);
                if view == "import" {
                    pairs.append_pair("platform", "pinterest");
                }
                if connected {
                    pairs.append_pair("pinterest_connected", "1");
                }
                if let Some(msg) = error_message {
                    pairs.append_pair("pinterest_error", msg);
                }
            }
            url.to_string()
        }
        PinterestOAuthTarget::Mobile { redirect_uri } => {
            let mut url = Url::parse(redirect_uri).unwrap_or_else(|_| {
                Url::parse(pinterest_oauth::DEFAULT_MOBILE_PINTEREST_REDIRECT_URI).unwrap()
            });
            {
                let mut pairs = url.query_pairs_mut();
                if connected {
                    pairs.append_pair("pinterest_connected", "1");
                }
                if let Some(msg) = error_message {
                    pairs.append_pair("pinterest_error", msg);
                }
            }
            url.to_string()
        }
    }
}
