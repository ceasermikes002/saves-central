//! Runtime configuration loaded from environment variables.

use std::fmt;
use url::Url;

/// Default HTTP listen port for the backend API.
/// Matches `Dockerfile`, `fly.toml`, and the Next.js proxy default (`8080`) so local development
/// does not collide with Next.js on port `3000`.
pub const DEFAULT_PORT: u16 = 8080;

/// Default maximum combined multipart body size accepted for platform export uploads (50 MB).
/// Covers tens of thousands of JSON-only saved posts and can be overridden with `MAX_IMPORT_BODY_BYTES`.
pub const DEFAULT_MAX_IMPORT_BODY_BYTES: usize = 50 * 1024 * 1024;

/// Minimum length in bytes required for the cookie-signing secret (`AUTH_SECRET`).
pub const MIN_AUTH_SECRET_BYTES: usize = 32;

/// Default sender identity used with Resend when `RESEND_FROM_EMAIL` is unset.
pub const DEFAULT_RESEND_FROM_EMAIL: &str = "Saves Central <onboarding@resend.dev>";

/// Default Resend HTTP API origin.
pub const DEFAULT_RESEND_API_BASE_URL: &str = "https://api.resend.com";

/// Default Gemini model used for context-aware library AI search.
/// Gemini Helium delivers Gemini 4 intelligence with ~1s latency for interactive search.
pub const DEFAULT_GEMINI_MODEL: &str = "gemini-helium";

/// High-throughput fallback Gemini model used automatically when the primary model times out
/// or returns a transient `503 Service Unavailable` during demand spikes.
pub const DEFAULT_GEMINI_FALLBACK_MODEL: &str = "gemini-3.5-flash-lite";

/// Default Gemini Interactions API origin.
pub const DEFAULT_GEMINI_API_BASE_URL: &str = "https://generativelanguage.googleapis.com";

/// Default local frontend origin used for post-OAuth and email-verification redirects when `FRONTEND_URL` is unset.
pub const DEFAULT_FRONTEND_URL: &str = "http://localhost:3000";

/// Default X OAuth callback URI routed through the same-origin Next.js proxy so session cookies are sent.
pub const DEFAULT_X_REDIRECT_URI: &str = "http://localhost:3000/api/v1/integrations/x/callback";

/// Default interval between automated background X bookmark syncs (14 days).
pub const DEFAULT_X_AUTO_SYNC_INTERVAL_DAYS: i64 = 14;

/// Default minimum cooldown between manual user-triggered X bookmark syncs (24 hours).
pub const DEFAULT_X_MANUAL_SYNC_COOLDOWN_HOURS: i64 = 24;

/// Default interval between background worker scans for due X syncs (6 hours).
/// Long enough that serverless Postgres (e.g. Neon scale-to-zero) stays suspended when idle,
/// while still running well within the 14-day automatic sync window.
pub const DEFAULT_X_WORKER_POLL_SECONDS: u64 = 21_600;

/// Default YouTube Data API v3 base URL used for playlist and video metadata lookups.
pub const DEFAULT_YOUTUBE_API_BASE_URL: &str = "https://www.googleapis.com/youtube/v3";

/// Default interval between automated background YouTube playlist syncs (7 days).
pub const DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS: i64 = 7;

/// Default minimum cooldown between manual user-triggered YouTube playlist syncs (1 hour).
pub const DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS: i64 = 1;

/// Default interval between background worker scans for due YouTube playlist syncs (6 hours).
pub const DEFAULT_YOUTUBE_WORKER_POLL_SECONDS: u64 = 21_600;

/// Monthly Pro subscription price in USD cents ($9.00/mo).
pub const DEFAULT_PRO_PRICE_MONTHLY_CENTS: i32 = 900;

/// Billing currency code.
pub const DEFAULT_BILLING_CURRENCY: &str = "USD";

/// Default monthly Gemini AI search cap for Free accounts.
pub const DEFAULT_BILLING_FREE_AI_SEARCH_LIMIT: i32 = 10;

/// Default monthly Gemini AI search fair-use cap for Pro accounts.
pub const DEFAULT_BILLING_PRO_AI_SEARCH_LIMIT: i32 = 200;

/// Default maximum number of manual collections for Free accounts (imported collections are unlimited).
pub const DEFAULT_BILLING_FREE_MANUAL_COLLECTION_LIMIT: i32 = 5;

/// Production Polar REST API v1 origin.
pub const DEFAULT_POLAR_API_BASE_URL: &str = "https://api.polar.sh";

/// Sandbox Polar REST API v1 origin.
pub const SANDBOX_POLAR_API_BASE_URL: &str = "https://sandbox-api.polar.sh";

/// Default RevenueCat REST API v1 origin.
pub const DEFAULT_REVENUECAT_API_BASE_URL: &str = "https://api.revenuecat.com";

/// Default RevenueCat entitlement identifier corresponding to the Pro plan.
pub const DEFAULT_REVENUECAT_ENTITLEMENT_ID: &str = "pro";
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

/// YouTube Data API v3 credentials and sync cadence configuration for public/unlisted playlists.
#[derive(Clone)]
pub struct YouTubeApiConfig {
    pub api_key: String,
    pub api_base_url: String,
    pub auto_sync_interval_days: i64,
    pub manual_sync_cooldown_hours: i64,
    pub worker_poll_seconds: u64,
}

impl fmt::Debug for YouTubeApiConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("YouTubeApiConfig")
            .field("api_key", &"[redacted]")
            .field("api_base_url", &self.api_base_url)
            .field("auto_sync_interval_days", &self.auto_sync_interval_days)
            .field(
                "manual_sync_cooldown_hours",
                &self.manual_sync_cooldown_hours,
            )
            .field("worker_poll_seconds", &self.worker_poll_seconds)
            .finish()
    }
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

/// Gemini API credentials and model settings for context-aware AI search.
#[derive(Clone)]
pub struct GeminiConfig {
    pub api_key: String,
    pub model: String,
    pub api_base_url: String,
}

impl fmt::Debug for GeminiConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GeminiConfig")
            .field("api_key", &"[redacted]")
            .field("model", &self.model)
            .field("api_base_url", &self.api_base_url)
            .finish()
    }
}

/// Polar.sh REST API v1 credentials for web checkouts, customer portal sessions, and sync.
#[derive(Clone)]
pub struct PolarConfig {
    pub access_token: String,
    pub product_id: String,
    pub early_adopter_discount_id: Option<String>,
    pub api_base_url: String,
    pub use_sandbox: bool,
}

impl fmt::Debug for PolarConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PolarConfig")
            .field("access_token", &"[redacted]")
            .field("product_id", &self.product_id)
            .field("early_adopter_discount_id", &self.early_adopter_discount_id)
            .field("api_base_url", &self.api_base_url)
            .field("use_sandbox", &self.use_sandbox)
            .finish()
    }
}

/// RevenueCat API and webhook verification settings for iOS App Store and Google Play IAP.
#[derive(Clone)]
pub struct RevenueCatConfig {
    pub api_key: Option<String>,
    /// Optional RevenueCat project ID (`proj...`). When set, subscriber sync uses REST API v2
    /// (`/v2/projects/{project_id}/customers/{id}/subscriptions`); otherwise it uses REST API v1.
    pub project_id: Option<String>,
    pub webhook_auth_header: Option<String>,
    pub webhook_signing_secret: Option<String>,
    pub entitlement_id: String,
    pub api_base_url: String,
    /// Allows RevenueCat Test Store (`TEST_STORE`) transactions to unlock Pro locally.
    /// Defaults to `true` in `APP_ENV=development` and `false` in `APP_ENV=production`.
    pub allow_test_store: bool,
}

impl fmt::Debug for RevenueCatConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RevenueCatConfig")
            .field("api_key", &self.api_key.as_ref().map(|_| "[redacted]"))
            .field("project_id", &self.project_id)
            .field(
                "webhook_auth_header",
                &self.webhook_auth_header.as_ref().map(|_| "[redacted]"),
            )
            .field(
                "webhook_signing_secret",
                &self.webhook_signing_secret.as_ref().map(|_| "[redacted]"),
            )
            .field("entitlement_id", &self.entitlement_id)
            .field("api_base_url", &self.api_base_url)
            .field("allow_test_store", &self.allow_test_store)
            .finish()
    }
}

/// Combined billing provider credentials and entitlement limits.
#[derive(Clone)]
pub struct BillingConfig {
    pub free_ai_search_limit: i32,
    pub pro_ai_search_limit: i32,
    pub free_manual_collection_limit: i32,
    pub polar: Option<PolarConfig>,
    pub polar_webhook_secret: Option<String>,
    pub revenuecat: Option<RevenueCatConfig>,
}

impl Default for BillingConfig {
    fn default() -> Self {
        Self {
            free_ai_search_limit: DEFAULT_BILLING_FREE_AI_SEARCH_LIMIT,
            pro_ai_search_limit: DEFAULT_BILLING_PRO_AI_SEARCH_LIMIT,
            free_manual_collection_limit: DEFAULT_BILLING_FREE_MANUAL_COLLECTION_LIMIT,
            polar: None,
            polar_webhook_secret: None,
            revenuecat: None,
        }
    }
}

impl fmt::Debug for BillingConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BillingConfig")
            .field("free_ai_search_limit", &self.free_ai_search_limit)
            .field("pro_ai_search_limit", &self.pro_ai_search_limit)
            .field(
                "free_manual_collection_limit",
                &self.free_manual_collection_limit,
            )
            .field("polar", &self.polar)
            .field(
                "polar_webhook_secret",
                &self.polar_webhook_secret.as_ref().map(|_| "[redacted]"),
            )
            .field("revenuecat", &self.revenuecat)
            .finish()
    }
}

/// Runtime environment mode controlling `.env` file layering and security defaults.
///
/// Resolved from `APP_ENV` (`development` / `production`), defaulting to `Development` in debug
/// builds (`cargo run`, `cargo test`) and `Production` in release builds (`cargo build --release`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppEnv {
    Development,
    Production,
}

impl AppEnv {
    /// Resolves the runtime environment from `APP_ENV`, falling back to the Cargo build profile.
    pub fn from_env() -> Result<Self, ConfigError> {
        resolve_app_env(optional_non_empty("APP_ENV"), cfg!(debug_assertions))
    }

    /// Returns the `.env` filenames loaded for this environment from highest to lowest precedence,
    /// mirroring Next.js environment file layering.
    pub fn env_files(self) -> &'static [&'static str] {
        match self {
            Self::Development => &[
                ".env.development.local",
                ".env.local",
                ".env.development",
                ".env",
            ],
            Self::Production => &[
                ".env.production.local",
                ".env.local",
                ".env.production",
                ".env",
            ],
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Production => "production",
        }
    }
}

impl fmt::Display for AppEnv {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Loads layered `.env` files from the current working directory for the active runtime
/// environment without overwriting variables already set in the process environment.
///
/// Precedence (highest to lowest):
/// 1. Process environment variables (shell, Docker, Fly secrets)
/// 2. `.env.<env>.local`
/// 3. `.env.local`
/// 4. `.env.<env>`
/// 5. `.env`
///
/// Returns the list of filenames that existed and were loaded.
pub fn load_env_files() -> Vec<&'static str> {
    let app_env = AppEnv::from_env().unwrap_or(if cfg!(debug_assertions) {
        AppEnv::Development
    } else {
        AppEnv::Production
    });

    let mut loaded = Vec::new();
    for &filename in app_env.env_files() {
        if dotenvy::from_path(filename).is_ok() {
            loaded.push(filename);
        }
    }
    loaded
}

/// Validated backend runtime settings.
#[derive(Clone)]
pub struct AppConfig {
    pub app_env: AppEnv,
    pub database_url: String,
    pub database_url_unpooled: Option<String>,
    pub port: u16,
    pub max_import_body_bytes: usize,
    pub auth_secret: String,
    pub auth_cookie_secure: bool,
    pub auth_require_email_verification: bool,
    pub resend: Option<ResendConfig>,
    pub gemini: Option<GeminiConfig>,
    pub frontend_url: String,
    pub x_oauth: Option<XOAuthConfig>,
    pub youtube_api: Option<YouTubeApiConfig>,
    pub billing: BillingConfig,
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
        let app_env = AppEnv::from_env()?;
        let database_url = required_non_empty("DATABASE_URL")?;
        let database_url_unpooled = optional_non_empty("DATABASE_URL_UNPOOLED");

        let port = resolve_port(optional_non_empty("PORT"))?;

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

        // Default to secure cookies in production and plain HTTP cookies in local development,
        // while always allowing an explicit AUTH_COOKIE_SECURE override.
        let auth_cookie_secure =
            resolve_auth_cookie_secure(optional_non_empty("AUTH_COOKIE_SECURE"), app_env)?;

        let frontend_url =
            resolve_frontend_url(optional_non_empty("FRONTEND_URL"), auth_cookie_secure)?;

        let resend = load_resend_config();
        let gemini = load_gemini_config();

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
        let youtube_api = load_youtube_api_config()?;
        let billing = load_billing_config(app_env)?;

        Ok(Self {
            app_env,
            database_url,
            database_url_unpooled,
            port,
            max_import_body_bytes,
            auth_secret,
            auth_cookie_secure,
            auth_require_email_verification,
            resend,
            gemini,
            frontend_url,
            x_oauth,
            youtube_api,
            billing,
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

/// Loads optional Gemini API settings for context-aware AI search.
fn load_gemini_config() -> Option<GeminiConfig> {
    let api_key = optional_non_empty("GEMINI_API_KEY")?;
    let model = optional_non_empty("GEMINI_MODEL")
        .unwrap_or_else(|| DEFAULT_GEMINI_MODEL.to_owned());
    let api_base_url = optional_non_empty("GEMINI_API_BASE_URL")
        .unwrap_or_else(|| DEFAULT_GEMINI_API_BASE_URL.to_owned())
        .trim_end_matches('/')
        .to_owned();

    Some(GeminiConfig {
        api_key,
        model,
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

/// Loads optional YouTube Data API v3 credentials and sync cadence settings.
fn load_youtube_api_config() -> Result<Option<YouTubeApiConfig>, ConfigError> {
    resolve_youtube_api_config(
        optional_non_empty("YOUTUBE_API_KEY"),
        optional_non_empty("YOUTUBE_API_BASE_URL"),
        optional_non_empty("YOUTUBE_AUTO_SYNC_INTERVAL_DAYS"),
        optional_non_empty("YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS"),
        optional_non_empty("YOUTUBE_WORKER_POLL_SECONDS"),
    )
}

fn resolve_youtube_api_config(
    api_key: Option<String>,
    api_base_url_raw: Option<String>,
    auto_sync_interval_days_raw: Option<String>,
    manual_sync_cooldown_hours_raw: Option<String>,
    worker_poll_seconds_raw: Option<String>,
) -> Result<Option<YouTubeApiConfig>, ConfigError> {
    let Some(api_key) = api_key.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };

    let api_base_url = match api_base_url_raw
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
    {
        Some(raw) => {
            let parsed = Url::parse(&raw).map_err(|error| ConfigError::InvalidEnv {
                key: "YOUTUBE_API_BASE_URL",
                detail: format!("invalid URL: {error}"),
            })?;
            if !matches!(parsed.scheme(), "http" | "https") {
                return Err(ConfigError::InvalidEnv {
                    key: "YOUTUBE_API_BASE_URL",
                    detail: format!(
                        "unsupported scheme '{}'; expected http or https",
                        parsed.scheme()
                    ),
                });
            }
            if parsed.host_str().is_none() {
                return Err(ConfigError::InvalidEnv {
                    key: "YOUTUBE_API_BASE_URL",
                    detail: "must include a hostname".to_owned(),
                });
            }
            raw.trim_end_matches('/').to_owned()
        }
        None => DEFAULT_YOUTUBE_API_BASE_URL.to_owned(),
    };

    let auto_sync_interval_days = parse_optional_positive_i64(
        "YOUTUBE_AUTO_SYNC_INTERVAL_DAYS",
        auto_sync_interval_days_raw,
    )?
    .unwrap_or(DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS);

    let manual_sync_cooldown_hours = parse_optional_positive_i64(
        "YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS",
        manual_sync_cooldown_hours_raw,
    )?
    .unwrap_or(DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS);

    let worker_poll_seconds = parse_optional_positive_u64(
        "YOUTUBE_WORKER_POLL_SECONDS",
        worker_poll_seconds_raw,
    )?
    .unwrap_or(DEFAULT_YOUTUBE_WORKER_POLL_SECONDS);

    Ok(Some(YouTubeApiConfig {
        api_key,
        api_base_url,
        auto_sync_interval_days,
        manual_sync_cooldown_hours,
        worker_poll_seconds,
    }))
}

/// Loads optional multi-provider billing credentials and quota thresholds.
///
/// All provider credentials are optional so local development and test suites run without
/// live Polar or RevenueCat keys.
fn load_billing_config(app_env: AppEnv) -> Result<BillingConfig, ConfigError> {
    let free_ai_search_limit = optional_positive_i32("BILLING_FREE_AI_SEARCH_LIMIT")?
        .unwrap_or(DEFAULT_BILLING_FREE_AI_SEARCH_LIMIT);
    let pro_ai_search_limit = optional_positive_i32("BILLING_PRO_AI_SEARCH_LIMIT")?
        .unwrap_or(DEFAULT_BILLING_PRO_AI_SEARCH_LIMIT);
    let free_manual_collection_limit =
        optional_positive_i32("BILLING_FREE_MANUAL_COLLECTION_LIMIT")?
            .unwrap_or(DEFAULT_BILLING_FREE_MANUAL_COLLECTION_LIMIT);

    let polar = load_polar_config(app_env)?;
    let polar_webhook_secret = optional_non_empty("POLAR_WEBHOOK_SECRET");
    let revenuecat = load_revenuecat_config(app_env)?;

    Ok(BillingConfig {
        free_ai_search_limit,
        pro_ai_search_limit,
        free_manual_collection_limit,
        polar,
        polar_webhook_secret,
        revenuecat,
    })
}

fn load_polar_config(app_env: AppEnv) -> Result<Option<PolarConfig>, ConfigError> {
    resolve_polar_config(
        app_env,
        optional_non_empty("POLAR_ACCESS_TOKEN"),
        optional_non_empty("POLAR_PRODUCT_ID"),
        optional_non_empty("POLAR_USE_SANDBOX"),
        optional_non_empty("POLAR_API_BASE_URL"),
        optional_non_empty("POLAR_EARLY_ADOPTER_DISCOUNT_ID"),
    )
}

fn resolve_polar_config(
    app_env: AppEnv,
    access_token: Option<String>,
    product_id: Option<String>,
    use_sandbox_raw: Option<String>,
    api_base_url_raw: Option<String>,
    early_adopter_discount_id: Option<String>,
) -> Result<Option<PolarConfig>, ConfigError> {
    let use_sandbox_env = match use_sandbox_raw {
        Some(raw) => parse_bool(&raw).ok_or_else(|| ConfigError::InvalidEnv {
            key: "POLAR_USE_SANDBOX",
            detail: "expected 'true' or 'false'".to_owned(),
        })?,
        None => false,
    };

    if app_env == AppEnv::Production && use_sandbox_env {
        return Err(ConfigError::InvalidEnv {
            key: "POLAR_USE_SANDBOX",
            detail: "cannot be enabled when APP_ENV=production".to_owned(),
        });
    }

    if let Some(ref raw_url) = api_base_url_raw
        && app_env == AppEnv::Production
        && is_polar_sandbox_url(raw_url)
    {
        return Err(ConfigError::InvalidEnv {
            key: "POLAR_API_BASE_URL",
            detail: "must not point to sandbox-api.polar.sh when APP_ENV=production".to_owned(),
        });
    }

    match (access_token, product_id) {
        (None, None) => Ok(None),
        (Some(_), None) => Err(ConfigError::MissingEnv("POLAR_PRODUCT_ID")),
        (None, Some(_)) => Err(ConfigError::MissingEnv("POLAR_ACCESS_TOKEN")),
        (Some(access_token), Some(product_id)) => {
            let api_base_url = api_base_url_raw
                .unwrap_or_else(|| {
                    if use_sandbox_env {
                        SANDBOX_POLAR_API_BASE_URL.to_owned()
                    } else {
                        DEFAULT_POLAR_API_BASE_URL.to_owned()
                    }
                })
                .trim_end_matches('/')
                .to_owned();
            let use_sandbox = use_sandbox_env || is_polar_sandbox_url(&api_base_url);

            Ok(Some(PolarConfig {
                access_token,
                product_id,
                early_adopter_discount_id,
                api_base_url,
                use_sandbox,
            }))
        }
    }
}

fn is_polar_sandbox_url(raw: &str) -> bool {
    if let Ok(parsed) = Url::parse(raw.trim())
        && let Some(host) = parsed.host_str()
    {
        return host.eq_ignore_ascii_case("sandbox-api.polar.sh");
    }
    raw.to_ascii_lowercase().contains("sandbox-api.polar.sh")
}

fn load_revenuecat_config(app_env: AppEnv) -> Result<Option<RevenueCatConfig>, ConfigError> {
    resolve_revenuecat_config(
        app_env,
        optional_non_empty("REVENUECAT_API_KEY"),
        optional_non_empty("REVENUECAT_PROJECT_ID"),
        optional_non_empty("REVENUECAT_WEBHOOK_AUTH_HEADER"),
        optional_non_empty("REVENUECAT_WEBHOOK_SIGNING_SECRET"),
        optional_non_empty("REVENUECAT_ENTITLEMENT_ID"),
        optional_non_empty("REVENUECAT_API_BASE_URL"),
        optional_non_empty("REVENUECAT_ALLOW_TEST_STORE"),
    )
}

#[allow(clippy::too_many_arguments)]
fn resolve_revenuecat_config(
    app_env: AppEnv,
    api_key: Option<String>,
    project_id: Option<String>,
    webhook_auth_header: Option<String>,
    webhook_signing_secret: Option<String>,
    entitlement_id_raw: Option<String>,
    api_base_url_raw: Option<String>,
    allow_test_store_raw: Option<String>,
) -> Result<Option<RevenueCatConfig>, ConfigError> {
    let allow_test_store = match allow_test_store_raw {
        Some(raw) => parse_bool(&raw).ok_or_else(|| ConfigError::InvalidEnv {
            key: "REVENUECAT_ALLOW_TEST_STORE",
            detail: "expected 'true' or 'false'".to_owned(),
        })?,
        None => matches!(app_env, AppEnv::Development),
    };

    if app_env == AppEnv::Production && allow_test_store {
        return Err(ConfigError::InvalidEnv {
            key: "REVENUECAT_ALLOW_TEST_STORE",
            detail: "cannot be enabled when APP_ENV=production".to_owned(),
        });
    }

    if api_key.is_none() && webhook_auth_header.is_none() && webhook_signing_secret.is_none() {
        return Ok(None);
    }

    let entitlement_id =
        entitlement_id_raw.unwrap_or_else(|| DEFAULT_REVENUECAT_ENTITLEMENT_ID.to_owned());
    let api_base_url = api_base_url_raw
        .unwrap_or_else(|| DEFAULT_REVENUECAT_API_BASE_URL.to_owned())
        .trim_end_matches('/')
        .to_owned();

    Ok(Some(RevenueCatConfig {
        api_key,
        project_id,
        webhook_auth_header,
        webhook_signing_secret,
        entitlement_id,
        api_base_url,
        allow_test_store,
    }))
}

fn optional_positive_i32(key: &'static str) -> Result<Option<i32>, ConfigError> {
    match optional_non_empty(key) {
        Some(raw) => {
            let parsed = raw.parse::<i32>().map_err(|error| ConfigError::InvalidEnv {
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
    parse_optional_positive_i64(key, optional_non_empty(key))
}

fn parse_optional_positive_i64(
    key: &'static str,
    raw: Option<String>,
) -> Result<Option<i64>, ConfigError> {
    match raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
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
    parse_optional_positive_u64(key, optional_non_empty(key))
}

fn parse_optional_positive_u64(
    key: &'static str,
    raw: Option<String>,
) -> Result<Option<u64>, ConfigError> {
    match raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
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

fn resolve_frontend_url(
    raw: Option<String>,
    require_https_origin: bool,
) -> Result<String, ConfigError> {
    let value = match raw {
        Some(configured) => configured,
        None if require_https_origin => return Err(ConfigError::MissingEnv("FRONTEND_URL")),
        None => DEFAULT_FRONTEND_URL.to_owned(),
    };

    let parsed = Url::parse(&value).map_err(|error| ConfigError::InvalidEnv {
        key: "FRONTEND_URL",
        detail: format!("invalid URL: {error}"),
    })?;

    match parsed.scheme() {
        "https" => {}
        "http" if !require_https_origin => {}
        "http" => {
            return Err(ConfigError::InvalidEnv {
                key: "FRONTEND_URL",
                detail: "must use https:// when AUTH_COOKIE_SECURE=true".to_owned(),
            });
        }
        scheme => {
            return Err(ConfigError::InvalidEnv {
                key: "FRONTEND_URL",
                detail: format!("unsupported scheme '{scheme}'; expected http or https"),
            });
        }
    }

    let Some(host) = parsed.host_str() else {
        return Err(ConfigError::InvalidEnv {
            key: "FRONTEND_URL",
            detail: "must include a hostname".to_owned(),
        });
    };

    if require_https_origin && is_loopback_host(host) {
        return Err(ConfigError::InvalidEnv {
            key: "FRONTEND_URL",
            detail: "must not point to localhost when AUTH_COOKIE_SECURE=true".to_owned(),
        });
    }

    Ok(value.trim_end_matches('/').to_owned())
}

fn is_loopback_host(host: &str) -> bool {
    let normalized = host.trim_matches(['[', ']']).to_ascii_lowercase();
    normalized == "localhost"
        || normalized.ends_with(".localhost")
        || normalized == "127.0.0.1"
        || normalized == "::1"
}

fn resolve_app_env(raw: Option<String>, debug_build: bool) -> Result<AppEnv, ConfigError> {
    match raw {
        Some(value) => match value.trim().to_ascii_lowercase().as_str() {
            "development" | "dev" | "local" => Ok(AppEnv::Development),
            "production" | "prod" => Ok(AppEnv::Production),
            _ => Err(ConfigError::InvalidEnv {
                key: "APP_ENV",
                detail: "expected 'development' or 'production'".to_owned(),
            }),
        },
        None if debug_build => Ok(AppEnv::Development),
        None => Ok(AppEnv::Production),
    }
}

fn resolve_port(raw: Option<String>) -> Result<u16, ConfigError> {
    match raw {
        Some(value) => value.parse::<u16>().map_err(|error| ConfigError::InvalidEnv {
            key: "PORT",
            detail: error.to_string(),
        }),
        None => Ok(DEFAULT_PORT),
    }
}

fn resolve_auth_cookie_secure(raw: Option<String>, app_env: AppEnv) -> Result<bool, ConfigError> {
    match raw {
        Some(value) => parse_bool(&value).ok_or_else(|| ConfigError::InvalidEnv {
            key: "AUTH_COOKIE_SECURE",
            detail: "expected 'true' or 'false'".to_owned(),
        }),
        None => Ok(app_env == AppEnv::Production),
    }
}

fn parse_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Some(true),
        "false" | "0" | "no" => Some(false),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_app_env_from_override_or_build_profile() {
        assert_eq!(resolve_app_env(None, true).unwrap(), AppEnv::Development);
        assert_eq!(resolve_app_env(None, false).unwrap(), AppEnv::Production);
        assert_eq!(
            resolve_app_env(Some("development".to_owned()), false).unwrap(),
            AppEnv::Development
        );
        assert_eq!(
            resolve_app_env(Some("dev".to_owned()), false).unwrap(),
            AppEnv::Development
        );
        assert_eq!(
            resolve_app_env(Some("production".to_owned()), true).unwrap(),
            AppEnv::Production
        );
        assert_eq!(
            resolve_app_env(Some("prod".to_owned()), true).unwrap(),
            AppEnv::Production
        );
        assert!(resolve_app_env(Some("staging".to_owned()), true).is_err());
    }

    #[test]
    fn layers_env_files_by_environment_mode() {
        assert_eq!(
            AppEnv::Development.env_files(),
            &[
                ".env.development.local",
                ".env.local",
                ".env.development",
                ".env",
            ]
        );
        assert_eq!(
            AppEnv::Production.env_files(),
            &[
                ".env.production.local",
                ".env.local",
                ".env.production",
                ".env",
            ]
        );
    }

    #[test]
    fn defaults_port_to_8080_and_parses_override() {
        assert_eq!(resolve_port(None).unwrap(), 8080);
        assert_eq!(resolve_port(Some("9090".to_owned())).unwrap(), 9090);
        assert!(resolve_port(Some("not-a-port".to_owned())).is_err());
    }

    #[test]
    fn defaults_auth_cookie_secure_by_app_env() {
        assert!(!resolve_auth_cookie_secure(None, AppEnv::Development).unwrap());
        assert!(resolve_auth_cookie_secure(None, AppEnv::Production).unwrap());
        assert!(resolve_auth_cookie_secure(Some("true".to_owned()), AppEnv::Development).unwrap());
        assert!(!resolve_auth_cookie_secure(Some("false".to_owned()), AppEnv::Production).unwrap());
        assert!(resolve_auth_cookie_secure(Some("maybe".to_owned()), AppEnv::Production).is_err());
    }

    #[test]
    fn defaults_frontend_url_only_for_local_http_dev() {
        let local = resolve_frontend_url(None, false).expect("local default allowed");
        assert_eq!(local, DEFAULT_FRONTEND_URL);

        let prod_err = resolve_frontend_url(None, true).expect_err("prod must require FRONTEND_URL");
        assert!(matches!(prod_err, ConfigError::MissingEnv("FRONTEND_URL")));
    }

    #[test]
    fn rejects_localhost_and_plain_http_in_production_mode() {
        assert!(resolve_frontend_url(Some("http://localhost:3000".to_owned()), true).is_err());
        assert!(resolve_frontend_url(Some("https://localhost:3000".to_owned()), true).is_err());
        assert!(resolve_frontend_url(Some("http://saves.example.com".to_owned()), true).is_err());
        assert!(resolve_frontend_url(Some("https://127.0.0.1:3000".to_owned()), true).is_err());
    }

    #[test]
    fn normalizes_trailing_slash_for_valid_https_frontend_url() {
        let resolved =
            resolve_frontend_url(Some("https://saves-central.vercel.app/".to_owned()), true)
                .expect("valid https frontend URL");
        assert_eq!(resolved, "https://saves-central.vercel.app");
    }

    #[test]
    fn production_rejects_polar_sandbox_flag_and_sandbox_url() {
        let err_flag = resolve_polar_config(
            AppEnv::Production,
            Some("polar_oat_live".to_owned()),
            Some("prod_live".to_owned()),
            Some("true".to_owned()),
            None,
            None,
        )
        .expect_err("production must reject POLAR_USE_SANDBOX=true");
        assert!(matches!(
            err_flag,
            ConfigError::InvalidEnv {
                key: "POLAR_USE_SANDBOX",
                ..
            }
        ));

        let err_url = resolve_polar_config(
            AppEnv::Production,
            Some("polar_oat_live".to_owned()),
            Some("prod_live".to_owned()),
            None,
            Some("https://sandbox-api.polar.sh/".to_owned()),
            None,
        )
        .expect_err("production must reject sandbox-api.polar.sh");
        assert!(matches!(
            err_url,
            ConfigError::InvalidEnv {
                key: "POLAR_API_BASE_URL",
                ..
            }
        ));

        let ok_prod = resolve_polar_config(
            AppEnv::Production,
            Some("polar_oat_live".to_owned()),
            Some("prod_live".to_owned()),
            Some("false".to_owned()),
            Some("https://api.polar.sh/".to_owned()),
            None,
        )
        .expect("production Polar config should succeed")
        .expect("Polar config should be Some");
        assert!(!ok_prod.use_sandbox);
        assert_eq!(ok_prod.api_base_url, "https://api.polar.sh");
    }

    #[test]
    fn development_allows_polar_sandbox_and_revenuecat_test_store() {
        let polar_dev = resolve_polar_config(
            AppEnv::Development,
            Some("polar_oat_dev".to_owned()),
            Some("prod_dev".to_owned()),
            Some("true".to_owned()),
            None,
            None,
        )
        .expect("dev Polar sandbox should be allowed")
        .expect("Polar config should be Some");
        assert!(polar_dev.use_sandbox);
        assert_eq!(polar_dev.api_base_url, SANDBOX_POLAR_API_BASE_URL);

        let rc_dev = resolve_revenuecat_config(
            AppEnv::Development,
            Some("sk_dev".to_owned()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .expect("dev RevenueCat config should succeed")
        .expect("RevenueCat config should be Some");
        assert!(rc_dev.allow_test_store);
    }

    #[test]
    fn production_rejects_revenuecat_test_store() {
        let err = resolve_revenuecat_config(
            AppEnv::Production,
            Some("sk_live".to_owned()),
            None,
            Some("Bearer secret".to_owned()),
            None,
            None,
            None,
            Some("true".to_owned()),
        )
        .expect_err("production must reject REVENUECAT_ALLOW_TEST_STORE=true");
        assert!(matches!(
            err,
            ConfigError::InvalidEnv {
                key: "REVENUECAT_ALLOW_TEST_STORE",
                ..
            }
        ));

        let ok_prod = resolve_revenuecat_config(
            AppEnv::Production,
            Some("sk_live".to_owned()),
            None,
            Some("Bearer secret".to_owned()),
            None,
            None,
            None,
            None,
        )
        .expect("production RevenueCat config should default test store to false")
        .expect("RevenueCat config should be Some");
        assert!(!ok_prod.allow_test_store);
    }

    #[test]
    fn resolves_youtube_api_config_defaults_overrides_and_validation() {
        // Missing or blank API key disables the integration cleanly.
        assert!(resolve_youtube_api_config(None, None, None, None, None)
            .unwrap()
            .is_none());
        assert!(
            resolve_youtube_api_config(Some("   ".to_owned()), None, None, None, None)
                .unwrap()
                .is_none()
        );

        // Defaults apply when only the API key is set.
        let defaults = resolve_youtube_api_config(
            Some("yt_secret_key_123".to_owned()),
            None,
            None,
            None,
            None,
        )
        .expect("default YouTube config should parse")
        .expect("YouTube config should be Some");
        assert_eq!(defaults.api_key, "yt_secret_key_123");
        assert_eq!(defaults.api_base_url, DEFAULT_YOUTUBE_API_BASE_URL);
        assert_eq!(
            defaults.auto_sync_interval_days,
            DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS
        );
        assert_eq!(
            defaults.manual_sync_cooldown_hours,
            DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS
        );
        assert_eq!(
            defaults.worker_poll_seconds,
            DEFAULT_YOUTUBE_WORKER_POLL_SECONDS
        );

        // Overrides parse positive cadences and strip trailing slashes on base URLs.
        let custom = resolve_youtube_api_config(
            Some("yt_secret_key_456".to_owned()),
            Some("http://127.0.0.1:9999/youtube/v3///".to_owned()),
            Some("3".to_owned()),
            Some("2".to_owned()),
            Some("3600".to_owned()),
        )
        .expect("custom YouTube config should parse")
        .expect("YouTube config should be Some");
        assert_eq!(custom.api_base_url, "http://127.0.0.1:9999/youtube/v3");
        assert_eq!(custom.auto_sync_interval_days, 3);
        assert_eq!(custom.manual_sync_cooldown_hours, 2);
        assert_eq!(custom.worker_poll_seconds, 3600);

        // Invalid base URLs and non-positive cadences are rejected.
        for bad_url in ["not-a-url", "ftp://googleapis.com/youtube/v3"] {
            let err = resolve_youtube_api_config(
                Some("yt_key".to_owned()),
                Some(bad_url.to_owned()),
                None,
                None,
                None,
            )
            .expect_err("invalid YOUTUBE_API_BASE_URL must fail");
            assert!(matches!(
                err,
                ConfigError::InvalidEnv {
                    key: "YOUTUBE_API_BASE_URL",
                    ..
                }
            ));
        }

        let bad_auto = resolve_youtube_api_config(
            Some("yt_key".to_owned()),
            None,
            Some("0".to_owned()),
            None,
            None,
        )
        .expect_err("zero auto-sync interval must fail");
        assert!(matches!(
            bad_auto,
            ConfigError::InvalidEnv {
                key: "YOUTUBE_AUTO_SYNC_INTERVAL_DAYS",
                ..
            }
        ));

        let bad_manual = resolve_youtube_api_config(
            Some("yt_key".to_owned()),
            None,
            None,
            Some("-1".to_owned()),
            None,
        )
        .expect_err("negative manual cooldown must fail");
        assert!(matches!(
            bad_manual,
            ConfigError::InvalidEnv {
                key: "YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS",
                ..
            }
        ));

        let bad_poll = resolve_youtube_api_config(
            Some("yt_key".to_owned()),
            None,
            None,
            None,
            Some("0".to_owned()),
        )
        .expect_err("zero worker poll must fail");
        assert!(matches!(
            bad_poll,
            ConfigError::InvalidEnv {
                key: "YOUTUBE_WORKER_POLL_SECONDS",
                ..
            }
        ));
    }

    #[test]
    fn redacts_youtube_api_key_in_debug_output() {
        let cfg = YouTubeApiConfig {
            api_key: "AIzaSy-super-secret-youtube-key".to_owned(),
            api_base_url: DEFAULT_YOUTUBE_API_BASE_URL.to_owned(),
            auto_sync_interval_days: DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS,
            manual_sync_cooldown_hours: DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS,
            worker_poll_seconds: DEFAULT_YOUTUBE_WORKER_POLL_SECONDS,
        };
        let rendered = format!("{cfg:?}");
        assert!(rendered.contains("[redacted]"));
        assert!(!rendered.contains("AIzaSy-super-secret-youtube-key"));
    }
}
