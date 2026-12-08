//! Runtime configuration loaded from environment variables.

use std::fmt;

/// Default maximum combined multipart body size accepted for platform export uploads (50 MB).
/// Covers tens of thousands of JSON-only saved posts and can be overridden with `MAX_IMPORT_BODY_BYTES`.
pub const DEFAULT_MAX_IMPORT_BODY_BYTES: usize = 50 * 1024 * 1024;

/// Minimum length in bytes required for the cookie-signing secret (`AUTH_SECRET`).
pub const MIN_AUTH_SECRET_BYTES: usize = 32;

/// Default sender identity used with Resend when `RESEND_FROM_EMAIL` is unset.
pub const DEFAULT_RESEND_FROM_EMAIL: &str = "Saves Central <onboarding@resend.dev>";

/// Default Resend HTTP API origin.
pub const DEFAULT_RESEND_API_BASE_URL: &str = "https://api.resend.com";

/// Default local frontend origin used for post-OAuth and email-verification redirects when `FRONTEND_URL` is unset.
pub const DEFAULT_FRONTEND_URL: &str = "http://localhost:3000";

/// Default X OAuth callback URI routed through the same-origin Next.js proxy so session cookies are sent.
pub const DEFAULT_X_REDIRECT_URI: &str = "http://localhost:3000/api/v1/integrations/x/callback";

/// Default interval between automated background X bookmark syncs (14 days).
pub const DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS: i64 = 14;

/// Default minimum cooldown between manual user-triggered X bookmark syncs (24 hours).
pub const DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS: i64 = 24;

/// Default interval between background worker scans for due X syncs (15 minutes).
pub const DEFAULT_X_WORKER_POLL_SECONDS: u64 = 900;

/// X (Twitter) OAuth 2.0 PKCE and sync cadence configuration.
#[derive(Clone)]
pub struct XOAuthConfig {
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
    pub auto_sync_interval_days: i64,
    pub manual_sync_cooldown_hours: i64,
    pub worker_poll_seconds: u64,
}

/// Resend HTTP API credentials and sender metadata for transactional auth emails.
#[derive(Clone)]
pub struct ResendConfig {
    pub api_key: String,
    pub from: String,
    pub api_base_url: String,
}

impl fmt::Debug for ResendConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ResendConfig")
            .field("api_key", &"[redacted]")
            .field("from", &self.from)
            .field("api_base_url", &self.api_base_url)
            .finish()
    }
}

/// Validated backend runtime settings.
#[derive(Clone)]
pub struct AppConfig {
    pub database_url: String,
    pub port: u16,
    pub max_import_body_bytes: usize,
    pub auth_secret: String,
    pub auth_cookie_secure: bool,
    pub auth_require_email_verification: bool,
    pub resend: Option<ResendConfig>,
    pub frontend_url: String,
    pub x_oauth: Option<XOAuthConfig>,
}

/// Errors encountered while reading or validating runtime configuration.
#[derive(Debug)]
pub enum ConfigError {
    MissingEnv(&'static str),
    InvalidEnv { key: &'static str, detail: String },
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingEnv(key) => write!(f, "missing required environment variable: {key}"),
            Self::InvalidEnv { key, detail } => {
                write!(f, "invalid environment variable {key}: {detail}")
            }
        }
    }
}

impl std::error::Error for ConfigError {}

impl AppConfig {
    /// Loads and validates runtime configuration from process environment variables.
    pub fn from_env() -> Result<Self, ConfigError> {
        let database_url = required_non_empty("DATABASE_URL")?;

        let port = match std::env::var("PORT") {
            Ok(raw) => raw.parse::<u16>().map_err(|error| ConfigError::InvalidEnv {
                key: "PORT",
                detail: error.to_string(),
            })?,
            Err(_) => 3000,
        };

        let max_import_body_bytes = std::env::var("MAX_IMPORT_BODY_BYTES")
            .ok()
            .and_then(|value| value.parse::<usize>().ok())
            .filter(|value| *value > 0)
            .unwrap_or(DEFAULT_MAX_IMPORT_BODY_BYTES);

        let auth_secret = required_non_empty("AUTH_SECRET")?;
        if auth_secret.len() < MIN_AUTH_SECRET_BYTES {
            return Err(ConfigError::InvalidEnv {
                key: "AUTH_SECRET",
                detail: format!("must be at least {MIN_AUTH_SECRET_BYTES} bytes long"),
            });
        }

        // Default to secure cookies in production; local HTTP development explicitly sets
        // AUTH_COOKIE_SECURE=false in backend/.env.
        let auth_cookie_secure = match std::env::var("AUTH_COOKIE_SECURE") {
            Ok(raw) => parse_bool(&raw).ok_or_else(|| ConfigError::InvalidEnv {
                key: "AUTH_COOKIE_SECURE",
                detail: "expected 'true' or 'false'".to_owned(),
            })?,
            Err(_) => true,
        };

        let frontend_url = optional_non_empty("FRONTEND_URL")
            .unwrap_or_else(|| DEFAULT_FRONTEND_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();

        let resend = load_resend_config();

        // Enable email verification automatically when Resend is configured so production
        // and configured dev setups verify signups by default; allow explicit override via env.
        let auth_require_email_verification = match optional_non_empty("AUTH_REQUIRE_EMAIL_VERIFICATION")
        {
            Some(raw) => parse_bool(&raw).ok_or_else(|| ConfigError::InvalidEnv {
                key: "AUTH_REQUIRE_EMAIL_VERIFICATION",
                detail: "expected 'true' or 'false'".to_owned(),
            })?,
            None => resend.is_some(),
        };

        let x_oauth = load_x_oauth_config(&frontend_url)?;

        Ok(Self {
            database_url,
            port,
            max_import_body_bytes,
            auth_secret,
            auth_cookie_secure,
            auth_require_email_verification,
            resend,
            frontend_url,
            x_oauth,
        })
    }
}

/// Loads optional Resend email delivery settings from environment variables.
fn load_resend_config() -> Option<ResendConfig> {
    let api_key = optional_non_empty("RESEND_API_KEY")?;
    let from =
        optional_non_empty("RESEND_FROM_EMAIL").unwrap_or_else(|| DEFAULT_RESEND_FROM_EMAIL.to_owned());
    let api_base_url = optional_non_empty("RESEND_API_BASE_URL")
        .unwrap_or_else(|| DEFAULT_RESEND_API_BASE_URL.to_owned())
        .trim_end_matches('/')
        .to_owned();

    Some(ResendConfig {
        api_key,
        from,
        api_base_url,
    })
}

/// Loads optional X OAuth credentials.
///
/// Accepts `X_CLIET_ID` as a temporary compatibility fallback with a warning if `X_CLIENT_ID` is
/// unset, preventing local setup breakage from a typo in `.env`.
fn load_x_oauth_config(frontend_url: &str) -> Result<Option<XOAuthConfig>, ConfigError> {
    let client_id = match optional_non_empty("X_CLIENT_ID") {
        Some(value) => Some(value),
        None => {
            let legacy = optional_non_empty("X_CLIET_ID");
            if legacy.is_some() {
                tracing::warn!(
                    "Reading X OAuth client ID from misspelled X_CLIET_ID; rename it to X_CLIENT_ID"
                );
            }
            legacy
        }
    };
    let client_secret = optional_non_empty("X_CLIENT_SECRET");

    match (client_id, client_secret) {
        (None, None) => Ok(None),
        (Some(_), None) => Err(ConfigError::MissingEnv("X_CLIENT_SECRET")),
        (None, Some(_)) => Err(ConfigError::MissingEnv("X_CLIENT_ID")),
        (Some(client_id), Some(client_secret)) => {
            let redirect_uri = optional_non_empty("X_REDIRECT_URI").unwrap_or_else(|| {
                if frontend_url == DEFAULT_FRONTEND_URL {
                    DEFAULT_X_REDIRECT_URI.to_owned()
                } else {
                    format!("{frontend_url}/api/v1/integrations/x/callback")
                }
            });

            let auto_sync_interval_days = optional_positive_i64("X_AUTO_SYNC_INTERVAL_DAYS")?
                .unwrap_or(DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS);
            let manual_sync_cooldown_hours = optional_positive_i64("X_MANUAL_SYNC_COOLDOWN_HOURS")?
                .unwrap_or(DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS);
            let worker_poll_seconds = optional_positive_u64("X_WORKER_POLL_SECONDS")?
                .unwrap_or(DEFAULT_X_WORKER_POLL_SECONDS);

            Ok(Some(XOAuthConfig {
                client_id,
                client_secret,
                redirect_uri,
                auto_sync_interval_days,
                manual_sync_cooldown_hours,
                worker_poll_seconds,
            }))
        }
    }
}

fn required_non_empty(key: &'static str) -> Result<String, ConfigError> {
    let value = std::env::var(key).map_err(|_| ConfigError::MissingEnv(key))?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ConfigError::MissingEnv(key));
    }
    Ok(trimmed.to_owned())
}

fn optional_non_empty(key: &'static str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn optional_positive_i64(key: &'static str) -> Result<Option<i64>, ConfigError> {
    match optional_non_empty(key) {
        Some(raw) => {
            let parsed = raw.parse::<i64>().map_err(|error| ConfigError::InvalidEnv {
                key,
                detail: error.to_string(),
            })?;
            if parsed <= 0 {
                return Err(ConfigError::InvalidEnv {
                    key,
                    detail: "must be a positive integer".to_owned(),
                });
            }
            Ok(Some(parsed))
        }
        None => Ok(None),
    }
}

fn optional_positive_u64(key: &'static str) -> Result<Option<u64>, ConfigError> {
    match optional_non_empty(key) {
        Some(raw) => {
            let parsed = raw.parse::<u64>().map_err(|error| ConfigError::InvalidEnv {
                key,
                detail: error.to_string(),
            })?;
            if parsed == 0 {
                return Err(ConfigError::InvalidEnv {
                    key,
                    detail: "must be a positive integer".to_owned(),
                });
            }
            Ok(Some(parsed))
        }
        None => Ok(None),
    }
}

fn parse_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Some(true),
        "false" | "0" | "no" => Some(false),
        _ => None,
    }
}
