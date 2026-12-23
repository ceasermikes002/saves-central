//! X (Twitter) OAuth 2.0 connection, callback, sync, and disconnect handlers.

use crate::{
    config::{
        DEFAULT_FRONTEND_URL, DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS,
        DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS,
    },
    error::ApiError,
    platforms::x::{
        importer::{self as x_importer, OAuthClientTarget, SyncTrigger},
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

/// Optional request body accepted by `POST /api/v1/integrations/x/connect`.
///
/// Web callers may send an empty body (defaulting to `client = "web"`). Native mobile callers pass
/// `{ "client": "mobile", "redirect_uri": "savescentral://x-callback" }`.
#[derive(Deserialize, Default)]
pub(crate) struct XConnectRequest {
    client: Option<String>,
    redirect_uri: Option<String>,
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
    payload: Option<Json<XConnectRequest>>,
) -> Result<Json<XConnectResponse>, ApiError> {
    let client = state.x_client.as_ref().ok_or_else(|| {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "X integration is not configured on this server (missing X_CLIENT_ID / X_CLIENT_SECRET).",
        )
    })?;
    let request = payload.map(|Json(body)| body).unwrap_or_default();
    let target = OAuthClientTarget::from_request(
        request.client.as_deref(),
        request.redirect_uri.as_deref(),
    )
    .map_err(|detail| ApiError::new(StatusCode::BAD_REQUEST, detail))?;

    let authorize_url =
        x_importer::start_oauth_connect(&state.pool, client, user.id, &target).await?;
    Ok(Json(XConnectResponse { authorize_url }))
}

/// Handles X's OAuth 2.0 callback redirect, resolves the initiating user and client via the
/// single-use PKCE `state` row (without requiring session cookies), stores encrypted tokens,
/// starts the initial bookmark sync, and redirects back to either the web UI or mobile deep link.
pub(crate) async fn x_oauth_callback(
    State(state): State<Arc<AppState>>,
    Query(query): Query<XOAuthCallbackQuery>,
) -> Response {
    let Some(client) = state.x_client.clone() else {
        let target = resolve_error_target(&state.pool, query.state.as_deref()).await;
        return Redirect::to(&build_x_redirect(
            &state.frontend_url,
            &target,
            "import",
            Some("X integration is not configured on this server."),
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
                    "X authorization was cancelled.".to_owned()
                } else {
                    format!("X authorization failed ({err_code}).")
                }
            });
        return Redirect::to(&build_x_redirect(
            &state.frontend_url,
            &target,
            "import",
            Some(&message),
            false,
        ))
        .into_response();
    }

    let (Some(code), Some(oauth_state)) = (query.code, query.state) else {
        return Redirect::to(&build_x_redirect(
            &state.frontend_url,
            &OAuthClientTarget::Web,
            "import",
            Some("Missing authorization code or state from X."),
            false,
        ))
        .into_response();
    };

    let completed = match x_importer::complete_oauth_callback(
        &state.pool,
        &client,
        &state.x_cipher,
        &code,
        &oauth_state,
    )
    .await
    {
        Ok(completed) => completed,
        Err((error, target)) => {
            tracing::warn!(error = %error, "X OAuth callback failed");
            return Redirect::to(&build_x_redirect(
                &state.frontend_url,
                &target,
                "import",
                Some(&error.to_string()),
                false,
            ))
            .into_response();
        }
    };

    // Spawn the initial full bookmark import asynchronously so the OAuth callback returns promptly
    // and the UI can display live sync progress via `/api/v1/integrations/x/status`.
    let pool = state.pool.clone();
    let cipher = state.x_cipher.clone();
    let user_id = completed.user_id;
    tokio::spawn(async move {
        if let Err(error) =
            x_importer::sync_user_bookmarks(&pool, &client, &cipher, user_id, SyncTrigger::Initial)
                .await
        {
            tracing::warn!(user_id, error = %error, "Initial X bookmark sync failed");
        }
    });

    Redirect::to(&build_x_redirect(
        &state.frontend_url,
        &completed.target,
        "x",
        None,
        true,
    ))
    .into_response()
}

async fn resolve_error_target(pool: &sqlx::PgPool, oauth_state: Option<&str>) -> OAuthClientTarget {
    let Some(state_token) = oauth_state.filter(|value| !value.trim().is_empty()) else {
        return OAuthClientTarget::Web;
    };
    x_importer::consume_oauth_state_target(pool, state_token)
        .await
        .ok()
        .flatten()
        .unwrap_or(OAuthClientTarget::Web)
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

fn build_x_redirect(
    frontend_url: &str,
    target: &OAuthClientTarget,
    view: &str,
    error_message: Option<&str>,
    connected: bool,
) -> String {
    match target {
        OAuthClientTarget::Web => {
            build_frontend_x_redirect(frontend_url, view, error_message, connected)
        }
        OAuthClientTarget::Mobile { redirect_uri } => {
            build_mobile_x_redirect(redirect_uri, error_message, connected)
        }
    }
}

fn build_mobile_x_redirect(
    redirect_uri: &str,
    error_message: Option<&str>,
    connected: bool,
) -> String {
    let mut url = Url::parse(redirect_uri).unwrap_or_else(|_| {
        Url::parse(x_importer::DEFAULT_MOBILE_X_REDIRECT_URI).expect("valid default mobile URL")
    });
    {
        let mut pairs = url.query_pairs_mut();
        if connected {
            pairs.append_pair("x_connected", "1");
        }
        if let Some(error) = error_message {
            pairs.append_pair("x_error", error);
        }
    }
    url.to_string()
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

#[cfg(test)]
mod tests {
    use super::{build_x_redirect, x_importer::OAuthClientTarget};

    #[test]
    fn builds_web_and_mobile_x_redirects() {
        let web_ok = build_x_redirect(
            "https://saves-central.xyz",
            &OAuthClientTarget::Web,
            "x",
            None,
            true,
        );
        assert_eq!(web_ok, "https://saves-central.xyz/library?view=x&x_connected=1");

        let mobile_ok = build_x_redirect(
            "https://saves-central.xyz",
            &OAuthClientTarget::Mobile {
                redirect_uri: "savescentral://x-callback".to_owned(),
            },
            "x",
            None,
            true,
        );
        assert_eq!(mobile_ok, "savescentral://x-callback?x_connected=1");

        let mobile_err = build_x_redirect(
            "https://saves-central.xyz",
            &OAuthClientTarget::Mobile {
                redirect_uri: "savescentral://x-callback".to_owned(),
            },
            "import",
            Some("X authorization was cancelled."),
            false,
        );
        assert_eq!(
            mobile_err,
            "savescentral://x-callback?x_error=X+authorization+was+cancelled."
        );
    }

    #[test]
    fn validates_mobile_redirect_uri_scheme() {
        assert!(OAuthClientTarget::from_request(None, None).is_ok());
        assert_eq!(
            OAuthClientTarget::from_request(Some("mobile"), None).unwrap(),
            OAuthClientTarget::Mobile {
                redirect_uri: "savescentral://x-callback".to_owned()
            }
        );
        assert!(
            OAuthClientTarget::from_request(Some("mobile"), Some("https://evil.example/cb"))
                .is_err()
        );
        assert!(OAuthClientTarget::from_request(Some("desktop"), None).is_err());
    }
}
