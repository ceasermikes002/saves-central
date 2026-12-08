//! HTTP client for X (Twitter) OAuth 2.0 PKCE token exchange and Bookmarks API v2.

use super::models::{
    XBookmarkFolder, XBookmarkFoldersResponse, XBookmarksResponse, XFolderBookmarksResponse,
    XMeResponse, XTokenResponse, XUser,
};
use crate::config::XOAuthConfig;
use reqwest::{Client, StatusCode};
use serde_json::Value;
use std::{fmt, time::Duration};
use url::Url;

/// OAuth 2.0 scopes required to read bookmarks, tweet details, account identity, and refresh offline.
pub const X_OAUTH_SCOPES: &str = "bookmark.read tweet.read users.read offline.access";

const DEFAULT_API_BASE_URL: &str = "https://api.x.com";
const DEFAULT_AUTHORIZE_URL: &str = "https://x.com/i/oauth2/authorize";
const HTTP_TIMEOUT: Duration = Duration::from_secs(30);

/// Structured errors returned by X API v2 requests.
#[derive(Debug)]
pub enum XApiError {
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

impl fmt::Display for XApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unauthorized(msg) => write!(f, "X authorization rejected: {msg}"),
            Self::InvalidGrant(msg) => write!(f, "X refresh token is no longer valid: {msg}"),
            Self::Forbidden(msg) => write!(f, "X API access forbidden: {msg}"),
            Self::RateLimited {
                retry_after_secs,
                message,
            } => match retry_after_secs {
                Some(secs) => write!(f, "X API rate limit reached (retry after {secs}s): {message}"),
                None => write!(f, "X API rate limit reached: {message}"),
            },
            Self::Upstream { status, message } => {
                write!(f, "X API returned HTTP {status}: {message}")
            }
            Self::Network(msg) => write!(f, "Could not reach X API: {msg}"),
        }
    }
}

impl std::error::Error for XApiError {}

/// Thin, testable client for X OAuth 2.0 and Bookmarks v2 endpoints.
#[derive(Clone)]
pub struct XApiClient {
    http: Client,
    config: XOAuthConfig,
    api_base_url: String,
    authorize_url: String,
}

impl XApiClient {
    /// Creates an X API client pointed at production `api.x.com`.
    pub fn new(config: XOAuthConfig) -> Result<Self, reqwest::Error> {
        let http = Client::builder().timeout(HTTP_TIMEOUT).build()?;
        Ok(Self {
            http,
            config,
            api_base_url: DEFAULT_API_BASE_URL.to_owned(),
            authorize_url: DEFAULT_AUTHORIZE_URL.to_owned(),
        })
    }

    #[cfg(test)]
    /// Creates a client pointing at a local mock server for deterministic tests.
    pub fn with_base_url(config: XOAuthConfig, api_base_url: String) -> Self {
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

    /// Returns the loaded X OAuth configuration.
    pub fn config(&self) -> &XOAuthConfig {
        &self.config
    }

    /// Builds the X OAuth 2.0 PKCE authorization URL to redirect the browser to.
    pub fn build_authorize_url(
        &self,
        state: &str,
        code_challenge: &str,
    ) -> Result<String, XApiError> {
        let mut url = Url::parse(&self.authorize_url)
            .map_err(|error| XApiError::Network(error.to_string()))?;
        url.query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &self.config.client_id)
            .append_pair("redirect_uri", &self.config.redirect_uri)
            .append_pair("scope", X_OAUTH_SCOPES)
            .append_pair("state", state)
            .append_pair("code_challenge", code_challenge)
            .append_pair("code_challenge_method", "S256");
        Ok(url.to_string())
    }

    /// Exchanges an authorization `code` and PKCE verifier for OAuth access and refresh tokens.
    pub async fn exchange_code(
        &self,
        code: &str,
        pkce_verifier: &str,
    ) -> Result<XTokenResponse, XApiError> {
        let url = format!("{}/2/oauth2/token", self.api_base_url);
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", self.config.redirect_uri.as_str()),
            ("code_verifier", pkce_verifier),
        ];

        let response = self
            .http
            .post(url)
            .basic_auth(&self.config.client_id, Some(&self.config.client_secret))
            .form(&form)
            .send()
            .await
            .map_err(|error| XApiError::Network(error.to_string()))?;

        parse_json_response(response, true).await
    }

    /// Exchanges a single-use X refresh token for a fresh access token and rotated refresh token.
    pub async fn refresh_access_token(
        &self,
        refresh_token: &str,
    ) -> Result<XTokenResponse, XApiError> {
        let url = format!("{}/2/oauth2/token", self.api_base_url);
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
            .map_err(|error| XApiError::Network(error.to_string()))?;

        parse_json_response(response, true).await
    }

    /// Retrieves the authenticated X user's ID, display name, and handle.
    pub async fn fetch_me(&self, access_token: &str) -> Result<XUser, XApiError> {
        let url = format!("{}/2/users/me", self.api_base_url);
        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .query(&[("user.fields", "name,username,profile_image_url,verified")])
            .send()
            .await
            .map_err(|error| XApiError::Network(error.to_string()))?;

        let me: XMeResponse = parse_json_response(response, false).await?;
        Ok(me.data)
    }

    /// Fetches a single page of bookmarks ordered most-recently-bookmarked first.
    pub async fn fetch_bookmarks_page(
        &self,
        access_token: &str,
        x_user_id: &str,
        pagination_token: Option<&str>,
        max_results: usize,
    ) -> Result<XBookmarksResponse, XApiError> {
        let clamped_max = max_results.clamp(1, 100).to_string();
        let url = format!("{}/2/users/{x_user_id}/bookmarks", self.api_base_url);
        let mut params: Vec<(&str, &str)> = vec![
            ("max_results", clamped_max.as_str()),
            ("expansions", "author_id,attachments.media_keys"),
            (
                "tweet.fields",
                "created_at,text,author_id,entities,attachments,public_metrics,lang,note_tweet",
            ),
            ("user.fields", "name,username,profile_image_url,verified"),
            (
                "media.fields",
                "type,url,preview_image_url,alt_text,width,height",
            ),
        ];
        if let Some(token) = pagination_token {
            params.push(("pagination_token", token));
        }

        let response = self
            .http
            .get(url)
            .bearer_auth(access_token)
            .query(&params)
            .send()
            .await
            .map_err(|error| XApiError::Network(error.to_string()))?;

        parse_json_response(response, false).await
    }

    /// Best-effort fetch of custom X Premium bookmark folders.
    ///
    /// Non-Premium X accounts typically return an empty `data` list or `403 Forbidden`; both are
    /// treated as "no folders available" (`Ok(None)`) so flat bookmarks still import cleanly into
    /// `"Other"` without failing the sync.
    pub async fn fetch_bookmark_folders_best_effort(
        &self,
        access_token: &str,
        x_user_id: &str,
    ) -> Result<Option<Vec<XBookmarkFolder>>, XApiError> {
        let mut folders = Vec::new();
        let mut next_token: Option<String> = None;

        for _ in 0..10 {
            let url = format!(
                "{}/2/users/{x_user_id}/bookmarks/folders",
                self.api_base_url
            );
            let mut request = self.http.get(url).bearer_auth(access_token);
            if let Some(token) = next_token.as_deref() {
                request = request.query(&[("pagination_token", token)]);
            }

            let response = request
                .send()
                .await
                .map_err(|error| XApiError::Network(error.to_string()))?;

            if response.status() == StatusCode::FORBIDDEN
                || response.status() == StatusCode::NOT_FOUND
            {
                return Ok(None);
            }

            let page: XBookmarkFoldersResponse = parse_json_response(response, false).await?;
            if let Some(data) = page.data {
                folders.extend(data);
            }
            next_token = page.meta.and_then(|meta| meta.next_token);
            if next_token.is_none() {
                break;
            }
        }

        Ok(Some(folders))
    }

    /// Best-effort fetch of tweet IDs belonging to a single X bookmark folder.
    pub async fn fetch_folder_tweet_ids_best_effort(
        &self,
        access_token: &str,
        x_user_id: &str,
        folder_id: &str,
    ) -> Result<Vec<String>, XApiError> {
        let mut tweet_ids = Vec::new();
        let mut next_token: Option<String> = None;

        for _ in 0..10 {
            let url = format!(
                "{}/2/users/{x_user_id}/bookmarks/folders/{folder_id}",
                self.api_base_url
            );
            let mut request = self.http.get(url).bearer_auth(access_token);
            if let Some(token) = next_token.as_deref() {
                request = request.query(&[("pagination_token", token)]);
            }

            let response = request
                .send()
                .await
                .map_err(|error| XApiError::Network(error.to_string()))?;

            if response.status() == StatusCode::FORBIDDEN
                || response.status() == StatusCode::NOT_FOUND
            {
                return Ok(Vec::new());
            }

            let page: XFolderBookmarksResponse = parse_json_response(response, false).await?;
            if let Some(items) = page.data {
                tweet_ids.extend(items.into_iter().map(|item| item.id));
            }
            next_token = page.meta.and_then(|meta| meta.next_token);
            if next_token.is_none() {
                break;
            }
        }

        Ok(tweet_ids)
    }
}

async fn parse_json_response<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
    is_token_endpoint: bool,
) -> Result<T, XApiError> {
    let status = response.status();
    let retry_after_secs = extract_retry_after_secs(response.headers());
    let body_text = response
        .text()
        .await
        .map_err(|error| XApiError::Network(error.to_string()))?;

    if status.is_success() {
        return serde_json::from_str::<T>(&body_text).map_err(|error| XApiError::Upstream {
            status: status.as_u16(),
            message: format!("Unexpected JSON payload from X API: {error}"),
        });
    }

    let detail = extract_error_detail(&body_text);
    match status {
        StatusCode::UNAUTHORIZED => Err(XApiError::Unauthorized(detail)),
        StatusCode::FORBIDDEN => Err(XApiError::Forbidden(detail)),
        StatusCode::TOO_MANY_REQUESTS => Err(XApiError::RateLimited {
            retry_after_secs,
            message: detail,
        }),
        StatusCode::BAD_REQUEST if is_token_endpoint && looks_like_invalid_grant(&body_text) => {
            Err(XApiError::InvalidGrant(detail))
        }
        _ => Err(XApiError::Upstream {
            status: status.as_u16(),
            message: detail,
        }),
    }
}

fn extract_retry_after_secs(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    if let Some(secs) = headers
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
    {
        return Some(secs);
    }
    let reset_epoch = headers
        .get("x-rate-limit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<i64>().ok())?;
    let now_epoch = chrono::Utc::now().timestamp();
    Some(reset_epoch.saturating_sub(now_epoch).max(1) as u64)
}

fn looks_like_invalid_grant(body_text: &str) -> bool {
    let lower = body_text.to_ascii_lowercase();
    lower.contains("invalid_grant")
        || lower.contains("token was invalid")
        || lower.contains("invalid_token")
}

fn extract_error_detail(body_text: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(body_text) {
        if let Some(desc) = value
            .get("error_description")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            return desc.to_owned();
        }
        if let Some(detail) = value
            .get("detail")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            return detail.to_owned();
        }
        if let Some(title) = value
            .get("title")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            return title.to_owned();
        }
        if let Some(err) = value
            .get("error")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            return err.to_owned();
        }
    }
    let trimmed = body_text.trim();
    if trimmed.is_empty() {
        "Empty error response from X API".to_owned()
    } else {
        trimmed.chars().take(240).collect()
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, routing::get};
    use serde_json::json;

    fn test_config() -> XOAuthConfig {
        XOAuthConfig {
            client_id: "test-client-id".to_owned(),
            client_secret: "test-client-secret".to_owned(),
            redirect_uri: "http://localhost:3000/api/v1/integrations/x/callback".to_owned(),
            auto_sync_interval_days: 14,
            manual_sync_cooldown_hours: 24,
            worker_poll_seconds: 900,
        }
    }

    #[test]
    fn builds_valid_pkce_authorize_url() {
        let client = XApiClient::with_base_url(test_config(), "http://127.0.0.1:9".to_owned());
        let url = client
            .build_authorize_url("state-123", "challenge-abc")
            .expect("build authorize URL");
        let parsed = Url::parse(&url).expect("valid URL");
        let params: std::collections::HashMap<_, _> = parsed.query_pairs().into_owned().collect();

        assert_eq!(params.get("response_type").map(String::as_str), Some("code"));
        assert_eq!(
            params.get("client_id").map(String::as_str),
            Some("test-client-id")
        );
        assert_eq!(params.get("scope").map(String::as_str), Some(X_OAUTH_SCOPES));
        assert_eq!(params.get("state").map(String::as_str), Some("state-123"));
        assert_eq!(
            params.get("code_challenge").map(String::as_str),
            Some("challenge-abc")
        );
        assert_eq!(
            params.get("code_challenge_method").map(String::as_str),
            Some("S256")
        );
    }

    #[tokio::test]
    async fn non_premium_403_on_folders_returns_none_without_error() {
        let app = Router::new().route(
            "/2/users/{id}/bookmarks/folders",
            get(|| async { (axum::http::StatusCode::FORBIDDEN, Json(json!({"detail": "Premium required"}))) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock X server");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = XApiClient::with_base_url(test_config(), format!("http://{addr}"));
        let folders = client
            .fetch_bookmark_folders_best_effort("access-tok", "user-1")
            .await
            .expect("403 on folders must degrade gracefully");
        assert!(folders.is_none());

        server.abort();
    }

    #[tokio::test]
    async fn fetches_bookmarks_page_and_detects_invalid_grant() {
        let app = Router::new()
            .route(
                "/2/users/{id}/bookmarks",
                get(|| async {
                    Json(json!({
                        "data": [
                            { "id": "999", "text": "Saved post #rust", "author_id": "42" }
                        ],
                        "includes": {
                            "users": [
                                { "id": "42", "name": "Rustacean", "username": "rustlang" }
                            ]
                        },
                        "meta": { "result_count": 1, "next_token": "tok-2" }
                    }))
                }),
            )
            .route(
                "/2/oauth2/token",
                axum::routing::post(|| async {
                    (
                        axum::http::StatusCode::BAD_REQUEST,
                        Json(json!({
                            "error": "invalid_grant",
                            "error_description": "Value passed for the token was invalid."
                        })),
                    )
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock X server");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = XApiClient::with_base_url(test_config(), format!("http://{addr}"));
        let page = client
            .fetch_bookmarks_page("access-tok", "user-1", None, 25)
            .await
            .expect("fetch bookmarks page");
        assert_eq!(page.data.unwrap().len(), 1);
        assert_eq!(page.meta.unwrap().next_token.as_deref(), Some("tok-2"));

        let err = client
            .refresh_access_token("stale-refresh")
            .await
            .expect_err("invalid grant should fail");
        assert!(matches!(err, XApiError::InvalidGrant(_)));

        server.abort();
    }
}
