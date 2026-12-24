//! HTTP client for Pinterest API v5 OAuth 2.0 token exchange, user account, boards, and pins.

use super::oauth_models::{
    PinterestBoardsResponse, PinterestPinsResponse, PinterestTokenResponse, PinterestUserAccount,
};
use crate::config::PinterestOAuthConfig;
use reqwest::{Client, StatusCode};
use serde_json::Value;
use std::{fmt, time::Duration};
use url::Url;

/// OAuth 2.0 scopes requested from Pinterest API v5 to read profile, boards (including secret),
/// and pins (including secret).
pub const PINTEREST_OAUTH_SCOPES: &str =
    "user_accounts:read,boards:read,boards:read_secret,pins:read,pins:read_secret";

const DEFAULT_AUTHORIZE_URL: &str = "https://www.pinterest.com/oauth/";
const HTTP_TIMEOUT: Duration = Duration::from_secs(30);

/// Structured errors returned by Pinterest API v5 requests.
#[derive(Debug)]
pub enum PinterestApiError {
    Unauthorized(String),
    InvalidGrant(String),
    Forbidden(String),
    RateLimited {
        retry_after_secs: Option<u64>,
        message: String,
    },
    Upstream {
        status: u16,
        message: String,
    },
    Network(String),
}

impl fmt::Display for PinterestApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unauthorized(msg) => write!(f, "Pinterest authorization rejected: {msg}"),
            Self::InvalidGrant(msg) => {
                write!(f, "Pinterest refresh token is no longer valid: {msg}")
            }
            Self::Forbidden(msg) => write!(f, "Pinterest API access forbidden: {msg}"),
            Self::RateLimited {
                retry_after_secs,
                message,
            } => match retry_after_secs {
                Some(secs) => {
                    write!(f, "Pinterest API rate limit reached (retry after {secs}s): {message}")
                }
                None => write!(f, "Pinterest API rate limit reached: {message}"),
            },
            Self::Upstream { status, message } => {
                write!(f, "Pinterest API returned HTTP {status}: {message}")
            }
            Self::Network(msg) => write!(f, "Could not reach Pinterest API: {msg}"),
        }
    }
}

impl std::error::Error for PinterestApiError {}

/// Thin, testable client for Pinterest API v5 OAuth and read endpoints.
#[derive(Clone)]
pub struct PinterestApiClient {
    http: Client,
    config: PinterestOAuthConfig,
    api_base_url: String,
    authorize_url: String,
}

impl PinterestApiClient {
    /// Creates a Pinterest API v5 client using the configured API origin (production or sandbox).
    pub fn new(config: PinterestOAuthConfig) -> Result<Self, reqwest::Error> {
        let http = Client::builder().timeout(HTTP_TIMEOUT).build()?;
        let api_base_url = config.api_base_url.trim_end_matches('/').to_owned();
        Ok(Self {
            http,
            config,
            api_base_url,
            authorize_url: DEFAULT_AUTHORIZE_URL.to_owned(),
        })
    }

    #[cfg(test)]
    /// Creates a client pointed at a local mock HTTP server for deterministic tests.
    pub fn with_base_url(config: PinterestOAuthConfig, api_base_url: String) -> Self {
        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()
            .expect("build test reqwest client");
        Self {
            http,
            config,
            api_base_url: api_base_url.trim_end_matches('/').to_owned(),
            authorize_url: DEFAULT_AUTHORIZE_URL.to_owned(),
        }
    }

    /// Returns the loaded Pinterest OAuth configuration.
    pub fn config(&self) -> &PinterestOAuthConfig {
        &self.config
    }

    /// Builds the Pinterest OAuth 2.0 authorization URL to redirect the user's browser to.
    pub fn build_authorize_url(
        &self,
        state: &str,
        redirect_uri: Option<&str>,
    ) -> Result<String, PinterestApiError> {
        let effective_redirect = redirect_uri.unwrap_or(&self.config.redirect_uri);
        let mut url = Url::parse(&self.authorize_url)
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;
        url.query_pairs_mut()
            .append_pair("client_id", &self.config.client_id)
            .append_pair("redirect_uri", effective_redirect)
            .append_pair("response_type", "code")
            .append_pair("scope", PINTEREST_OAUTH_SCOPES)
            .append_pair("state", state);
        Ok(url.to_string())
    }

    /// Exchanges an authorization `code` for Pinterest access and refresh tokens.
    pub async fn exchange_code(
        &self,
        code: &str,
        redirect_uri: Option<&str>,
    ) -> Result<PinterestTokenResponse, PinterestApiError> {
        let effective_redirect = redirect_uri.unwrap_or(&self.config.redirect_uri);
        let url = format!("{}/v5/oauth/token", self.api_base_url);
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", effective_redirect),
            ("continuous_refresh", "true"),
        ];

        let response = self
            .http
            .post(url)
            .basic_auth(&self.config.client_id, Some(&self.config.client_secret))
            .form(&form)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, true).await
    }

    /// Exchanges a refresh token for a fresh Pinterest access token.
    pub async fn refresh_access_token(
        &self,
        refresh_token: &str,
    ) -> Result<PinterestTokenResponse, PinterestApiError> {
        let url = format!("{}/v5/oauth/token", self.api_base_url);
        let form = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
        ];

        let response = self
            .http
            .post(url)
            .basic_auth(&self.config.client_id, Some(&self.config.client_secret))
            .form(&form)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, true).await
    }

    /// Fetches the signed-in Pinterest account identity (`GET /v5/user_account`).
    pub async fn fetch_user_account(
        &self,
        access_token: &str,
    ) -> Result<PinterestUserAccount, PinterestApiError> {
        let url = format!("{}/v5/user_account", self.api_base_url);
        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, false).await
    }

    /// Fetches a page of the user's Pinterest boards (`GET /v5/boards`).
    pub async fn fetch_boards_page(
        &self,
        access_token: &str,
        bookmark: Option<&str>,
    ) -> Result<PinterestBoardsResponse, PinterestApiError> {
        let url = format!("{}/v5/boards", self.api_base_url);
        let mut query = vec![("page_size", "100"), ("privacy", "ALL")];
        if let Some(cursor) = bookmark {
            query.push(("bookmark", cursor));
        }

        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .query(&query)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, false).await
    }

    /// Fetches a page of pins inside a single board (`GET /v5/boards/{board_id}/pins`).
    pub async fn fetch_board_pins_page(
        &self,
        access_token: &str,
        board_id: &str,
        bookmark: Option<&str>,
    ) -> Result<PinterestPinsResponse, PinterestApiError> {
        let url = format!("{}/v5/boards/{board_id}/pins", self.api_base_url);
        let mut query = vec![("page_size", "100")];
        if let Some(cursor) = bookmark {
            query.push(("bookmark", cursor));
        }

        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .query(&query)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, false).await
    }

    /// Fetches a page of the user's pins across all boards (`GET /v5/pins`).
    pub async fn fetch_pins_page(
        &self,
        access_token: &str,
        bookmark: Option<&str>,
    ) -> Result<PinterestPinsResponse, PinterestApiError> {
        let url = format!("{}/v5/pins", self.api_base_url);
        let mut query = vec![("page_size", "100")];
        if let Some(cursor) = bookmark {
            query.push(("bookmark", cursor));
        }

        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .query(&query)
            .send()
            .await
            .map_err(|error| PinterestApiError::Network(error.to_string()))?;

        parse_json_response(response, false).await
    }
}

async fn parse_json_response<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
    is_token_endpoint: bool,
) -> Result<T, PinterestApiError> {
    let status = response.status();
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    let body = response
        .text()
        .await
        .map_err(|error| PinterestApiError::Network(error.to_string()))?;

    if status.is_success() {
        return serde_json::from_str::<T>(&body).map_err(|error| PinterestApiError::Upstream {
            status: status.as_u16(),
            message: format!("Failed to parse Pinterest API JSON: {error}"),
        });
    }

    let detail = extract_error_detail(&body);
    let lower = body.to_ascii_lowercase();

    if status == StatusCode::TOO_MANY_REQUESTS {
        return Err(PinterestApiError::RateLimited {
            retry_after_secs: retry_after,
            message: detail,
        });
    }

    if is_token_endpoint
        && (status == StatusCode::BAD_REQUEST || status == StatusCode::UNAUTHORIZED)
        && (lower.contains("invalid_grant") || lower.contains("invalid_token"))
    {
        return Err(PinterestApiError::InvalidGrant(detail));
    }

    if status == StatusCode::UNAUTHORIZED {
        return Err(PinterestApiError::Unauthorized(detail));
    }

    if status == StatusCode::FORBIDDEN {
        return Err(PinterestApiError::Forbidden(detail));
    }

    Err(PinterestApiError::Upstream {
        status: status.as_u16(),
        message: detail,
    })
}

fn extract_error_detail(body: &str) -> String {
    if let Ok(json) = serde_json::from_str::<Value>(body) {
        for key in ["message", "error_description", "detail", "error"] {
            if let Some(msg) = json.get(key).and_then(Value::as_str) {
                let trimmed = msg.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_owned();
                }
            }
        }
    }
    let trimmed = body.trim();
    if trimmed.is_empty() {
        "Empty error response from Pinterest API".to_owned()
    } else {
        trimmed.chars().take(240).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        http::HeaderMap,
        routing::{get, post},
    };
    use serde_json::json;

    fn test_config() -> PinterestOAuthConfig {
        PinterestOAuthConfig {
            client_id: "1500001".to_owned(),
            client_secret: "secret-123".to_owned(),
            redirect_uri: "https://saves-central.xyz/api/v1/integrations/pinterest/callback"
                .to_owned(),
            api_base_url: "https://api.pinterest.com".to_owned(),
            use_sandbox: false,
            auto_sync_interval_days: 14,
            manual_sync_cooldown_hours: 1,
            worker_poll_seconds: 21_600,
        }
    }

    #[test]
    fn builds_valid_authorize_url() {
        let client = PinterestApiClient::new(test_config()).unwrap();
        let url = client
            .build_authorize_url("csrf-state-123", None)
            .expect("build url");
        let parsed = Url::parse(&url).unwrap();
        assert_eq!(parsed.host_str(), Some("www.pinterest.com"));
        assert_eq!(parsed.path(), "/oauth/");
        let pairs: std::collections::HashMap<_, _> = parsed.query_pairs().into_owned().collect();
        assert_eq!(pairs.get("client_id").map(String::as_str), Some("1500001"));
        assert_eq!(pairs.get("response_type").map(String::as_str), Some("code"));
        assert_eq!(
            pairs.get("scope").map(String::as_str),
            Some(PINTEREST_OAUTH_SCOPES)
        );
        assert_eq!(
            pairs.get("state").map(String::as_str),
            Some("csrf-state-123")
        );
    }

    #[tokio::test]
    async fn exchanges_token_and_fetches_account_and_boards() {
        let mock_app = Router::new()
            .route(
                "/v5/oauth/token",
                post(|headers: HeaderMap| async move {
                    assert!(headers.get("authorization").is_some());
                    Json(json!({
                        "access_token": "pina_test_access",
                        "refresh_token": "pinr_test_refresh",
                        "expires_in": 2592000,
                        "scope": "boards:read pins:read user_accounts:read"
                    }))
                }),
            )
            .route(
                "/v5/user_account",
                get(|| async {
                    Json(json!({
                        "username": "quadups_demo",
                        "account_type": "PINNER",
                        "board_count": 2,
                        "pin_count": 5
                    }))
                }),
            )
            .route(
                "/v5/boards",
                get(|| async {
                    Json(json!({
                        "items": [{
                            "id": "111222",
                            "name": "Architecture",
                            "privacy": "PUBLIC"
                        }],
                        "bookmark": null
                    }))
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock pinterest server");
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let client = PinterestApiClient::with_base_url(test_config(), format!("http://{addr}"));
        let token = client.exchange_code("code-xyz", None).await.unwrap();
        assert_eq!(token.access_token, "pina_test_access");
        assert_eq!(token.refresh_token.as_deref(), Some("pinr_test_refresh"));

        let account = client
            .fetch_user_account(&token.access_token)
            .await
            .unwrap();
        assert_eq!(account.username, "quadups_demo");

        let boards = client
            .fetch_boards_page(&token.access_token, None)
            .await
            .unwrap();
        assert_eq!(boards.items.len(), 1);
        assert_eq!(boards.items[0].name, "Architecture");

        server.abort();
    }
}
