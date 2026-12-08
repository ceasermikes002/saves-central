//! Runtime configuration loaded from environment variables.

use std::fmt;

/// Default maximum combined multipart body size accepted for platform export uploads (50 MB).
/// Covers tens of thousands of JSON-only saved posts and can be overridden with `MAX_IMPORT_BODY_BYTES`.
pub const DEFAULT_MAX_IMPORT_BODY_BYTES: usize = 50 * 1024 * 1024;

/// Minimum length in bytes required for the cookie-signing secret (`AUTH_SECRET`).
pub const MIN_AUTH_SECRET_BYTES: usize = 32;

/// Validated backend runtime settings.
#[derive(Clone)]
pub struct AppConfig {
    pub database_url: String,
    pub port: u16,
    pub max_import_body_bytes: usize,
    pub auth_secret: String,
    pub auth_cookie_secure: bool,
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

        Ok(Self {
            database_url,
            port,
            max_import_body_bytes,
            auth_secret,
            auth_cookie_secure,
        })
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

fn parse_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Some(true),
        "false" | "0" | "no" => Some(false),
        _ => None,
    }
}
