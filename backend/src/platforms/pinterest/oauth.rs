//! Pinterest OAuth 2.0 connection management, board/pin sync, and periodic background worker.

use super::{
    client::{PinterestApiClient, PinterestApiError},
    importer as pinterest_importer,
    oauth_models::{
        PinterestApiBoard, PinterestApiPin, PinterestConnectionStatusResponse, normalize_api_sync,
    },
};
use crate::platforms::x::{
    crypto::{CryptoError, TokenCipher, generate_oauth_state},
    importer::{SyncTrigger, validate_mobile_redirect_uri},
};
use chrono::{DateTime, Duration, Utc};
use sqlx::PgPool;
use std::fmt;
use url::Url;
use uuid::Uuid;

const PLATFORM_PINTEREST: &str = "pinterest";
const OAUTH_STATE_TTL_MINUTES: i64 = 15;
const TOKEN_REFRESH_BUFFER_SECS: i64 = 300;
const STALE_SYNC_LOCK_MINUTES: i64 = 30;
const MAX_BOARD_PAGES: usize = 10;
const MAX_PINS_PAGES_PER_BOARD: usize = 10;
const MAX_LOOSE_PINS_PAGES: usize = 10;
const SCHEDULED_ERROR_RETRY_HOURS: i64 = 6;

/// Default custom-scheme callback URI used when mobile initiates Pinterest OAuth.
pub const DEFAULT_MOBILE_PINTEREST_REDIRECT_URI: &str = "savescentral://pinterest-callback";

/// Target client that initiated a Pinterest OAuth 2.0 handshake.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PinterestOAuthTarget {
    Web { callback_uri: Option<String> },
    Mobile { redirect_uri: String },
}

impl PinterestOAuthTarget {
    /// Builds a validated target from optional request fields, defaulting to `Web`.
    ///
    /// For `Web` callers, an optional `redirect_uri` is accepted only if it points to the
    /// `/api/v1/integrations/pinterest/callback` route on an allowlisted Saves Central origin
    /// (`saves-central.xyz`, `*.vercel.app`, or `localhost`), enabling Vercel preview branches
    /// to authenticate directly against the shared backend without open-redirect risk.
    pub fn from_request(
        client: Option<&str>,
        redirect_uri: Option<&str>,
    ) -> Result<Self, String> {
        match client.map(str::trim).filter(|value| !value.is_empty()) {
            None | Some("web") => {
                let callback_uri = match redirect_uri.map(str::trim).filter(|v| !v.is_empty()) {
                    Some(candidate) => {
                        validate_web_callback_uri(candidate)?;
                        Some(candidate.to_owned())
                    }
                    None => None,
                };
                Ok(Self::Web { callback_uri })
            }
            Some("mobile") => {
                let candidate = redirect_uri
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .unwrap_or(DEFAULT_MOBILE_PINTEREST_REDIRECT_URI);
                validate_mobile_redirect_uri(candidate)?;
                Ok(Self::Mobile {
                    redirect_uri: candidate.to_owned(),
                })
            }
            Some(other) => Err(format!(
                "Unsupported OAuth client '{other}'. Expected 'web' or 'mobile'."
            )),
        }
    }

    fn from_db_columns(client_type: &str, redirect_uri: Option<String>) -> Self {
        if client_type == "mobile" {
            let uri = redirect_uri
                .filter(|value| validate_mobile_redirect_uri(value).is_ok())
                .unwrap_or_else(|| DEFAULT_MOBILE_PINTEREST_REDIRECT_URI.to_owned());
            Self::Mobile { redirect_uri: uri }
        } else {
            let callback_uri = redirect_uri.filter(|v| validate_web_callback_uri(v).is_ok());
            Self::Web { callback_uri }
        }
    }

    fn client_type_str(&self) -> &'static str {
        match self {
            Self::Web { .. } => "web",
            Self::Mobile { .. } => "mobile",
        }
    }

    fn stored_redirect_uri(&self) -> Option<&str> {
        match self {
            Self::Web { callback_uri } => callback_uri.as_deref(),
            Self::Mobile { redirect_uri } => Some(redirect_uri.as_str()),
        }
    }

    /// Returns the OAuth callback URL to send to Pinterest (only overridden for allowlisted web
    /// preview/localhost origins; mobile always uses the server's HTTPS callback URL).
    fn pinterest_oauth_redirect_uri(&self) -> Option<&str> {
        match self {
            Self::Web { callback_uri } => callback_uri.as_deref(),
            Self::Mobile { .. } => None,
        }
    }
}

/// Validates that an optional web callback override targets our Pinterest callback path on
/// an allowlisted Saves Central origin (`saves-central.xyz`, `*.vercel.app`, or `localhost`).
pub fn validate_web_callback_uri(candidate: &str) -> Result<(), String> {
    let parsed = Url::parse(candidate)
        .map_err(|_| "Web callback redirect_uri must be a valid URL.".to_owned())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Callback redirect_uri must not include credentials.".to_owned());
    }
    if parsed.path() != "/api/v1/integrations/pinterest/callback" {
        return Err(
            "Callback redirect_uri must point to /api/v1/integrations/pinterest/callback."
                .to_owned(),
        );
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("Callback redirect_uri must not include query or fragment.".to_owned());
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| "Callback redirect_uri must include a host.".to_owned())?;
    let is_local =
        (host == "localhost" || host == "127.0.0.1") && matches!(parsed.scheme(), "http" | "https");
    let is_prod = (host == "saves-central.xyz" || host == "www.saves-central.xyz")
        && parsed.scheme() == "https";
    let is_vercel_preview = host.ends_with(".vercel.app")
        && host.len() > ".vercel.app".len()
        && parsed.scheme() == "https";

    if is_local || is_prod || is_vercel_preview {
        Ok(())
    } else {
        Err(format!("Unsupported Pinterest OAuth callback host '{host}'."))
    }
}

/// Output of a completed Pinterest OAuth callback containing the user and initiating client.
#[derive(Debug, Clone)]
pub struct CompletedPinterestCallback {
    pub user_id: i64,
    pub target: PinterestOAuthTarget,
}

/// Summary returned after a Pinterest board/pin sync completes.
#[derive(Debug, Clone)]
pub struct PinterestSyncOutcome {
    pub batch_id: Uuid,
    pub fetched_items: usize,
    pub imported_collections: usize,
}

/// Errors produced during Pinterest OAuth handshake or sync execution.
#[derive(Debug)]
pub enum PinterestSyncError {
    NotConnected,
    ReauthRequired(String),
    AlreadyInProgress,
    CooldownActive {
        next_manual_sync_at: DateTime<Utc>,
        cooldown_hours: i64,
    },
    InvalidOAuthState,
    Api(PinterestApiError),
    Crypto(String),
    Database(sqlx::Error),
}

impl fmt::Display for PinterestSyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotConnected => write!(f, "Pinterest account is not connected."),
            Self::ReauthRequired(msg) => write!(f, "{msg}"),
            Self::AlreadyInProgress => {
                write!(f, "A Pinterest sync is already running for this account.")
            }
            Self::CooldownActive {
                next_manual_sync_at,
                cooldown_hours,
            } => write!(
                f,
                "Manual Pinterest sync is limited to once every {cooldown_hours}h. Try again after {}.",
                next_manual_sync_at.to_rfc3339()
            ),
            Self::InvalidOAuthState => {
                write!(f, "Pinterest authorization session expired or invalid. Please try connecting again.")
            }
            Self::Api(err) => write!(f, "{err}"),
            Self::Crypto(msg) => write!(f, "Credential encryption error: {msg}"),
            Self::Database(err) => write!(f, "Database error: {err}"),
        }
    }
}

impl std::error::Error for PinterestSyncError {}

impl From<PinterestApiError> for PinterestSyncError {
    fn from(error: PinterestApiError) -> Self {
        Self::Api(error)
    }
}

impl From<CryptoError> for PinterestSyncError {
    fn from(error: CryptoError) -> Self {
        Self::Crypto(error.to_string())
    }
}

impl From<sqlx::Error> for PinterestSyncError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

#[derive(sqlx::FromRow)]
struct ConnectionRow {
    id: Uuid,
    external_user_id: String,
    external_username: Option<String>,
    external_display_name: Option<String>,
    access_token_encrypted: String,
    refresh_token_encrypted: Option<String>,
    token_expires_at: Option<DateTime<Utc>>,
    status: String,
    last_synced_at: Option<DateTime<Utc>>,
    last_manual_sync_at: Option<DateTime<Utc>>,
    next_scheduled_sync_at: Option<DateTime<Utc>>,
    sync_in_progress: bool,
    last_sync_error: Option<String>,
    updated_at: DateTime<Utc>,
}

/// Looks up the initiating OAuth target for a pending `state` token without consuming it.
pub async fn peek_oauth_state_target(
    pool: &PgPool,
    state: &str,
) -> Option<PinterestOAuthTarget> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT client_type, redirect_uri
        FROM platform_oauth_states
        WHERE state = $1
          AND platform = $2
          AND expires_at > NOW()
        "#,
    )
    .bind(state)
    .bind(PLATFORM_PINTEREST)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    row.map(|(client_type, redirect_uri)| {
        PinterestOAuthTarget::from_db_columns(&client_type, redirect_uri)
    })
}

/// Generates a single-use CSRF `state` row in PostgreSQL and returns the Pinterest authorize URL.
pub async fn start_oauth_connect(
    pool: &PgPool,
    client: &PinterestApiClient,
    user_id: i64,
    target: &PinterestOAuthTarget,
) -> Result<String, PinterestSyncError> {
    let state = generate_oauth_state();
    let expires_at = Utc::now() + Duration::minutes(OAUTH_STATE_TTL_MINUTES);

    let _ = sqlx::query("DELETE FROM platform_oauth_states WHERE expires_at < NOW()")
        .execute(pool)
        .await;

    sqlx::query(
        r#"
        INSERT INTO platform_oauth_states (
            state, user_id, platform, pkce_verifier, client_type, redirect_uri, expires_at
        )
        VALUES ($1, $2, $3, 'none', $4, $5, $6)
        "#,
    )
    .bind(&state)
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .bind(target.client_type_str())
    .bind(target.stored_redirect_uri())
    .bind(expires_at)
    .execute(pool)
    .await?;

    let authorize_url = client.build_authorize_url(&state, target.pinterest_oauth_redirect_uri())?;
    Ok(authorize_url)
}

/// Consumes the single-use `state` row, exchanges the authorization code for encrypted tokens,
/// fetches the user's Pinterest identity, and upserts `platform_connections`.
pub async fn complete_oauth_callback(
    pool: &PgPool,
    client: &PinterestApiClient,
    cipher: &TokenCipher,
    state: &str,
    code: &str,
) -> Result<CompletedPinterestCallback, PinterestSyncError> {
    let row: Option<(i64, String, Option<String>)> = sqlx::query_as(
        r#"
        DELETE FROM platform_oauth_states
        WHERE state = $1
          AND platform = $2
          AND expires_at > NOW()
        RETURNING user_id, client_type, redirect_uri
        "#,
    )
    .bind(state)
    .bind(PLATFORM_PINTEREST)
    .fetch_optional(pool)
    .await?;

    let (user_id, client_type, redirect_uri) = row.ok_or(PinterestSyncError::InvalidOAuthState)?;
    let target = PinterestOAuthTarget::from_db_columns(&client_type, redirect_uri);

    let token = client
        .exchange_code(code, target.pinterest_oauth_redirect_uri())
        .await?;
    let account = client.fetch_user_account(&token.access_token).await?;

    let access_enc = cipher.encrypt(&token.access_token)?;
    let refresh_enc = match token.refresh_token.as_deref() {
        Some(raw) if !raw.is_empty() => Some(cipher.encrypt(raw)?),
        _ => None,
    };

    let expires_at = token
        .expires_in
        .map(|secs| Utc::now() + Duration::seconds(secs.max(0)));
    let next_scheduled = Utc::now() + Duration::days(client.config().auto_sync_interval_days);
    let external_user_id = account
        .id
        .clone()
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| account.username.clone());
    let display_name = account
        .business_name
        .clone()
        .filter(|name| !name.trim().is_empty())
        .or_else(|| Some(account.username.clone()));

    sqlx::query(
        r#"
        INSERT INTO platform_connections (
            id, user_id, platform, external_user_id, external_username, external_display_name,
            access_token_encrypted, refresh_token_encrypted, token_expires_at, scope,
            status, next_scheduled_sync_at, sync_in_progress, last_sync_error, updated_at
        )
        VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10,
            'connected', $11, FALSE, NULL, NOW()
        )
        ON CONFLICT (user_id, platform) DO UPDATE SET
            external_user_id = EXCLUDED.external_user_id,
            external_username = EXCLUDED.external_username,
            external_display_name = EXCLUDED.external_display_name,
            access_token_encrypted = EXCLUDED.access_token_encrypted,
            refresh_token_encrypted = COALESCE(
                EXCLUDED.refresh_token_encrypted,
                platform_connections.refresh_token_encrypted
            ),
            token_expires_at = EXCLUDED.token_expires_at,
            scope = EXCLUDED.scope,
            status = 'connected',
            next_scheduled_sync_at = EXCLUDED.next_scheduled_sync_at,
            sync_in_progress = FALSE,
            last_sync_error = NULL,
            updated_at = NOW()
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .bind(&external_user_id)
    .bind(&account.username)
    .bind(&display_name)
    .bind(&access_enc)
    .bind(&refresh_enc)
    .bind(expires_at)
    .bind(&token.scope)
    .bind(next_scheduled)
    .execute(pool)
    .await?;

    tracing::info!(
        user_id,
        pinterest_username = %account.username,
        sandbox = client.config().use_sandbox,
        "Connected Pinterest account via OAuth 2.0"
    );

    Ok(CompletedPinterestCallback { user_id, target })
}

/// Returns the user's current Pinterest OAuth connection state, cadence windows, and pin count.
pub async fn get_connection_status(
    pool: &PgPool,
    user_id: i64,
    configured: bool,
    sandbox: bool,
    auto_sync_interval_days: i64,
    manual_sync_cooldown_hours: i64,
) -> Result<PinterestConnectionStatusResponse, sqlx::Error> {
    let saved_item_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM saved_items WHERE user_id = $1 AND platform = $2",
    )
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .fetch_one(pool)
    .await?;

    let row: Option<ConnectionRow> = sqlx::query_as(
        r#"
        SELECT id, external_user_id, external_username, external_display_name,
               access_token_encrypted, refresh_token_encrypted, token_expires_at,
               status, last_synced_at, last_manual_sync_at, next_scheduled_sync_at,
               sync_in_progress, last_sync_error, updated_at
        FROM platform_connections
        WHERE user_id = $1 AND platform = $2
        "#,
    )
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .fetch_optional(pool)
    .await?;

    let Some(conn) = row else {
        return Ok(PinterestConnectionStatusResponse {
            configured,
            sandbox,
            connected: false,
            status: None,
            pinterest_user_id: None,
            pinterest_username: None,
            pinterest_display_name: None,
            last_synced_at: None,
            next_scheduled_sync_at: None,
            last_manual_sync_at: None,
            next_manual_sync_at: None,
            manual_sync_available: false,
            sync_in_progress: false,
            last_sync_error: None,
            saved_item_count,
            auto_sync_interval_days,
            manual_sync_cooldown_hours,
        });
    };

    let next_manual_sync_at = conn
        .last_manual_sync_at
        .map(|ts| ts + Duration::hours(manual_sync_cooldown_hours));
    let now = Utc::now();
    let stale_cutoff = now - Duration::minutes(STALE_SYNC_LOCK_MINUTES);
    let sync_in_progress = conn.sync_in_progress && conn.updated_at > stale_cutoff;
    let manual_sync_available = configured
        && conn.status != "reauth_required"
        && !sync_in_progress
        && next_manual_sync_at.map(|next| now >= next).unwrap_or(true);

    Ok(PinterestConnectionStatusResponse {
        configured,
        sandbox,
        connected: true,
        status: Some(conn.status),
        pinterest_user_id: Some(conn.external_user_id),
        pinterest_username: conn.external_username,
        pinterest_display_name: conn.external_display_name,
        last_synced_at: conn.last_synced_at,
        next_scheduled_sync_at: conn.next_scheduled_sync_at,
        last_manual_sync_at: conn.last_manual_sync_at,
        next_manual_sync_at,
        manual_sync_available,
        sync_in_progress,
        last_sync_error: conn.last_sync_error,
        saved_item_count,
        auto_sync_interval_days,
        manual_sync_cooldown_hours,
    })
}

/// Disconnects the user's Pinterest integration while keeping already-synced pins intact.
pub async fn disconnect(pool: &PgPool, user_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM platform_connections WHERE user_id = $1 AND platform = $2")
        .bind(user_id)
        .bind(PLATFORM_PINTEREST)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM platform_oauth_states WHERE user_id = $1 AND platform = $2")
        .bind(user_id)
        .bind(PLATFORM_PINTEREST)
        .execute(pool)
        .await?;
    tracing::info!(user_id, "Disconnected Pinterest OAuth integration");
    Ok(())
}

/// Runs a full Pinterest board & pin sync for `user_id`, refreshing expired access tokens
/// automatically and persisting normalized pins via `platforms::pinterest::importer::persist`.
pub async fn sync_user_pinterest(
    pool: &PgPool,
    client: &PinterestApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    trigger: SyncTrigger,
) -> Result<PinterestSyncOutcome, PinterestSyncError> {
    let conn = acquire_sync_lock(pool, client, user_id, trigger).await?;

    let batch_id = Uuid::new_v4();
    if let Err(error) = sqlx::query(
        r#"
        INSERT INTO import_batches (id, user_id, platform, status, trigger_source)
        VALUES ($1, $2, $3, 'processing', $4)
        "#,
    )
    .bind(batch_id)
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .bind(trigger.as_str())
    .execute(pool)
    .await
    {
        let _ = release_sync_lock_on_error(pool, conn.id, "Failed to create sync batch", false).await;
        return Err(PinterestSyncError::Database(error));
    }

    let run_result =
        execute_sync_locked(pool, client, cipher, user_id, &conn, batch_id, trigger).await;

    match run_result {
        Ok(outcome) => Ok(outcome),
        Err(error) => {
            let reauth = matches!(
                error,
                PinterestSyncError::ReauthRequired(_)
                    | PinterestSyncError::Api(PinterestApiError::Unauthorized(_))
                    | PinterestSyncError::Api(PinterestApiError::InvalidGrant(_))
            );
            let message = error.to_string();
            let _ = sqlx::query(
                r#"
                UPDATE import_batches
                SET status = 'failed',
                    error_message = $2,
                    completed_at = NOW()
                WHERE id = $1
                "#,
            )
            .bind(batch_id)
            .bind(&message)
            .execute(pool)
            .await;
            let _ = release_sync_lock_on_error(pool, conn.id, &message, reauth).await;
            Err(error)
        }
    }
}

async fn acquire_sync_lock(
    pool: &PgPool,
    client: &PinterestApiClient,
    user_id: i64,
    trigger: SyncTrigger,
) -> Result<ConnectionRow, PinterestSyncError> {
    let mut tx = pool.begin().await?;
    let row: Option<ConnectionRow> = sqlx::query_as(
        r#"
        SELECT id, external_user_id, external_username, external_display_name,
               access_token_encrypted, refresh_token_encrypted, token_expires_at,
               status, last_synced_at, last_manual_sync_at, next_scheduled_sync_at,
               sync_in_progress, last_sync_error, updated_at
        FROM platform_connections
        WHERE user_id = $1 AND platform = $2
        FOR UPDATE
        "#,
    )
    .bind(user_id)
    .bind(PLATFORM_PINTEREST)
    .fetch_optional(&mut *tx)
    .await?;

    let conn = row.ok_or(PinterestSyncError::NotConnected)?;
    if conn.status == "reauth_required" {
        return Err(PinterestSyncError::ReauthRequired(
            "Pinterest authorization expired. Reconnect your Pinterest account.".to_owned(),
        ));
    }

    let now = Utc::now();
    let stale_cutoff = now - Duration::minutes(STALE_SYNC_LOCK_MINUTES);
    if conn.sync_in_progress && conn.updated_at > stale_cutoff {
        return Err(PinterestSyncError::AlreadyInProgress);
    }

    if trigger == SyncTrigger::Manual
        && let Some(last_manual) = conn.last_manual_sync_at
    {
        let cooldown_hours = client.config().manual_sync_cooldown_hours;
        let next_allowed = last_manual + Duration::hours(cooldown_hours);
        if now < next_allowed {
            return Err(PinterestSyncError::CooldownActive {
                next_manual_sync_at: next_allowed,
                cooldown_hours,
            });
        }
    }

    sqlx::query(
        r#"
        UPDATE platform_connections
        SET sync_in_progress = TRUE,
            last_sync_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(conn.id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(conn)
}

async fn release_sync_lock_on_error(
    pool: &PgPool,
    connection_id: Uuid,
    error_message: &str,
    reauth_required: bool,
) -> Result<(), sqlx::Error> {
    let next_status = if reauth_required {
        "reauth_required"
    } else {
        "error"
    };
    let retry_at = Utc::now() + Duration::hours(SCHEDULED_ERROR_RETRY_HOURS);
    sqlx::query(
        r#"
        UPDATE platform_connections
        SET sync_in_progress = FALSE,
            status = $2,
            last_sync_error = $3,
            next_scheduled_sync_at = CASE WHEN $2 = 'error' THEN $4 ELSE next_scheduled_sync_at END,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(connection_id)
    .bind(next_status)
    .bind(error_message)
    .bind(retry_at)
    .execute(pool)
    .await?;
    Ok(())
}

async fn ensure_fresh_access_token(
    pool: &PgPool,
    client: &PinterestApiClient,
    cipher: &TokenCipher,
    conn: &ConnectionRow,
) -> Result<String, PinterestSyncError> {
    let needs_refresh = conn
        .token_expires_at
        .map(|exp| exp <= Utc::now() + Duration::seconds(TOKEN_REFRESH_BUFFER_SECS))
        .unwrap_or(false);

    if !needs_refresh {
        return Ok(cipher.decrypt(&conn.access_token_encrypted)?);
    }

    let Some(ref refresh_enc) = conn.refresh_token_encrypted else {
        return Err(PinterestSyncError::ReauthRequired(
            "Pinterest access token expired and no refresh token is stored. Reconnect Pinterest."
                .to_owned(),
        ));
    };

    let refresh_plain = cipher.decrypt(refresh_enc)?;

    let refreshed = client.refresh_access_token(&refresh_plain).await?;
    let new_access_enc = cipher.encrypt(&refreshed.access_token)?;
    let new_refresh_enc = match refreshed.refresh_token.as_deref() {
        Some(raw) if !raw.is_empty() => Some(cipher.encrypt(raw)?),
        _ => None,
    };
    let new_expires_at = refreshed
        .expires_in
        .map(|secs| Utc::now() + Duration::seconds(secs.max(0)));

    sqlx::query(
        r#"
        UPDATE platform_connections
        SET access_token_encrypted = $2,
            refresh_token_encrypted = COALESCE($3, refresh_token_encrypted),
            token_expires_at = $4,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(conn.id)
    .bind(&new_access_enc)
    .bind(&new_refresh_enc)
    .bind(new_expires_at)
    .execute(pool)
    .await?;

    Ok(refreshed.access_token)
}

async fn execute_sync_locked(
    pool: &PgPool,
    client: &PinterestApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    conn: &ConnectionRow,
    batch_id: Uuid,
    trigger: SyncTrigger,
) -> Result<PinterestSyncOutcome, PinterestSyncError> {
    let access_token = ensure_fresh_access_token(pool, client, cipher, conn).await?;

    let mut boards: Vec<PinterestApiBoard> = Vec::new();
    let mut board_bookmark: Option<String> = None;
    for _ in 0..MAX_BOARD_PAGES {
        let page = client
            .fetch_boards_page(&access_token, board_bookmark.as_deref())
            .await?;
        boards.extend(page.items);
        match page.bookmark.filter(|b| !b.trim().is_empty()) {
            Some(next) => board_bookmark = Some(next),
            None => break,
        }
    }

    let mut board_pins: Vec<(String, Vec<PinterestApiPin>)> = Vec::with_capacity(boards.len());
    for board in &boards {
        let mut pins_for_board: Vec<PinterestApiPin> = Vec::new();
        let mut pin_bookmark: Option<String> = None;
        for _ in 0..MAX_PINS_PAGES_PER_BOARD {
            match client
                .fetch_board_pins_page(&access_token, &board.id, pin_bookmark.as_deref())
                .await
            {
                Ok(page) => {
                    pins_for_board.extend(page.items);
                    match page.bookmark.filter(|b| !b.trim().is_empty()) {
                        Some(next) => pin_bookmark = Some(next),
                        None => break,
                    }
                }
                Err(PinterestApiError::Forbidden(_)) => {
                    // Secret/protected boards may return 403 if secret scope wasn't granted.
                    tracing::debug!(
                        user_id,
                        board_id = %board.id,
                        "Skipping Pinterest board due to 403 Forbidden"
                    );
                    break;
                }
                Err(other) => return Err(PinterestSyncError::Api(other)),
            }
        }
        board_pins.push((board.id.clone(), pins_for_board));
    }

    let mut loose_pins: Vec<PinterestApiPin> = Vec::new();
    let mut pins_bookmark: Option<String> = None;
    for _ in 0..MAX_LOOSE_PINS_PAGES {
        match client
            .fetch_pins_page(&access_token, pins_bookmark.as_deref())
            .await
        {
            Ok(page) => {
                loose_pins.extend(page.items);
                match page.bookmark.filter(|b| !b.trim().is_empty()) {
                    Some(next) => pins_bookmark = Some(next),
                    None => break,
                }
            }
            Err(PinterestApiError::Forbidden(_)) => break,
            Err(other) => return Err(PinterestSyncError::Api(other)),
        }
    }

    let import = normalize_api_sync(
        &boards,
        &board_pins,
        &loose_pins,
        conn.external_username.as_deref(),
    );
    let fetched_items = import.items.len();
    let imported_collections = import.collections.len();

    pinterest_importer::persist(pool, user_id, batch_id, import).await?;

    let now = Utc::now();
    let next_scheduled = now + Duration::days(client.config().auto_sync_interval_days);
    let set_manual_ts = trigger == SyncTrigger::Manual;

    sqlx::query(
        r#"
        UPDATE platform_connections
        SET status = 'connected',
            sync_in_progress = FALSE,
            last_synced_at = $2,
            last_manual_sync_at = CASE WHEN $3 THEN $2 ELSE last_manual_sync_at END,
            next_scheduled_sync_at = $4,
            last_sync_error = NULL,
            last_batch_id = $5,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(conn.id)
    .bind(now)
    .bind(set_manual_ts)
    .bind(next_scheduled)
    .bind(batch_id)
    .execute(pool)
    .await?;

    tracing::info!(
        user_id,
        %batch_id,
        trigger = trigger.as_str(),
        fetched_items,
        imported_collections,
        "Completed Pinterest OAuth sync"
    );

    Ok(PinterestSyncOutcome {
        batch_id,
        fetched_items,
        imported_collections,
    })
}

/// Spawns a lightweight background worker that periodically syncs connected Pinterest accounts
/// whose `next_scheduled_sync_at` window has elapsed.
pub fn spawn_pinterest_sync_worker(
    pool: PgPool,
    client: PinterestApiClient,
    cipher: TokenCipher,
) {
    let poll_secs = client.config().worker_poll_seconds;
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(poll_secs));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // Skip the immediate startup tick so server boot doesn't hammer the database.
        interval.tick().await;

        loop {
            interval.tick().await;
            let due_users: Vec<i64> = match sqlx::query_scalar(
                r#"
                SELECT user_id
                FROM platform_connections
                WHERE platform = $1
                  AND status = 'connected'
                  AND sync_in_progress = FALSE
                  AND next_scheduled_sync_at <= NOW()
                ORDER BY next_scheduled_sync_at ASC
                LIMIT 25
                "#,
            )
            .bind(PLATFORM_PINTEREST)
            .fetch_all(&pool)
            .await
            {
                Ok(rows) => rows,
                Err(error) => {
                    tracing::warn!(error = %error, "Pinterest scheduled sync scan failed");
                    continue;
                }
            };

            for user_id in due_users {
                if let Err(error) =
                    sync_user_pinterest(&pool, &client, &cipher, user_id, SyncTrigger::Scheduled)
                        .await
                {
                    tracing::warn!(
                        user_id,
                        error = %error,
                        "Scheduled Pinterest sync failed for user"
                    );
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_web_callback_allowlist() {
        assert!(
            validate_web_callback_uri(
                "https://saves-central.xyz/api/v1/integrations/pinterest/callback"
            )
            .is_ok()
        );
        assert!(
            validate_web_callback_uri(
                "https://saves-central-git-feat-pinterest-oauth-team.vercel.app/api/v1/integrations/pinterest/callback"
            )
            .is_ok()
        );
        assert!(
            validate_web_callback_uri(
                "http://localhost:3000/api/v1/integrations/pinterest/callback"
            )
            .is_ok()
        );

        assert!(
            validate_web_callback_uri(
                "https://evil.example/api/v1/integrations/pinterest/callback"
            )
            .is_err()
        );
        assert!(
            validate_web_callback_uri("https://saves-central.xyz/wrong/path").is_err()
        );
        assert!(
            validate_web_callback_uri(
                "http://saves-central.xyz/api/v1/integrations/pinterest/callback"
            )
            .is_err()
        );
    }
}
