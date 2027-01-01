//! X OAuth connection management, incremental bookmark sync, and periodic background worker.

use super::{
    client::{XApiClient, XApiError},
    crypto::{TokenCipher, generate_oauth_state, generate_pkce_pair},
    models::{NormalizedXBookmark, XBookmarkFolder, XConnectionStatusResponse, normalize_tweet},
};
use crate::{
    billing::BillingService,
    repositories::platform_accounts::{
        ResolvedPlatformAccount, SLOT_ALT, account_collections_lock_key,
    },
};
use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use std::{
    collections::{HashMap, HashSet},
    fmt,
};
use uuid::Uuid;

const PLATFORM_X: &str = "x";
const OAUTH_STATE_TTL_MINUTES: i64 = 10;
const TOKEN_REFRESH_BUFFER_SECS: i64 = 300;
const STALE_SYNC_LOCK_MINUTES: i64 = 30;
const MAX_BOOKMARK_PAGES: usize = 10;
const INITIAL_PAGE_SIZE: usize = 100;
const INCREMENTAL_FIRST_PAGE_SIZE: usize = 25;
const CONSECUTIVE_KNOWN_STOP_THRESHOLD: usize = 5;
const ITEM_UPSERT_CHUNK_SIZE: usize = 250;
const SCHEDULED_ERROR_RETRY_HOURS: i64 = 6;

/// Default custom-scheme callback URI used when mobile initiates X OAuth without an override.
pub const DEFAULT_MOBILE_X_REDIRECT_URI: &str = "savescentral://x-callback";

/// Allowed URL scheme for native mobile OAuth callback redirects (prevents open redirects).
const ALLOWED_MOBILE_REDIRECT_SCHEME: &str = "savescentral";

/// Target client that initiated an X OAuth 2.0 PKCE handshake.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OAuthClientTarget {
    Web,
    Mobile { redirect_uri: String },
}

impl OAuthClientTarget {
    /// Builds a validated target from optional request fields, defaulting to `Web`.
    pub fn from_request(
        client: Option<&str>,
        redirect_uri: Option<&str>,
    ) -> Result<Self, String> {
        match client.map(str::trim).filter(|value| !value.is_empty()) {
            None | Some("web") => Ok(Self::Web),
            Some("mobile") => {
                let candidate = redirect_uri
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .unwrap_or(DEFAULT_MOBILE_X_REDIRECT_URI);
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
                .unwrap_or_else(|| DEFAULT_MOBILE_X_REDIRECT_URI.to_owned());
            Self::Mobile { redirect_uri: uri }
        } else {
            Self::Web
        }
    }

    fn client_type_str(&self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Mobile { .. } => "mobile",
        }
    }

    fn redirect_uri_str(&self) -> Option<&str> {
        match self {
            Self::Web => None,
            Self::Mobile { redirect_uri } => Some(redirect_uri.as_str()),
        }
    }
}

/// Validates that a mobile OAuth redirect URI uses the app's registered custom scheme and has no
/// embedded credentials.
pub fn validate_mobile_redirect_uri(candidate: &str) -> Result<(), String> {
    let parsed = url::Url::parse(candidate)
        .map_err(|_| "Mobile redirect_uri must be a valid URL.".to_owned())?;
    if !parsed
        .scheme()
        .eq_ignore_ascii_case(ALLOWED_MOBILE_REDIRECT_SCHEME)
    {
        return Err(format!(
            "Mobile redirect_uri must use the '{ALLOWED_MOBILE_REDIRECT_SCHEME}://' scheme."
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Mobile redirect_uri must not include credentials.".to_owned());
    }
    Ok(())
}

/// Consumed single-use OAuth 2.0 PKCE state row identifying the initiating user, target account
/// slot, and client type (web or mobile).
#[derive(Debug, Clone)]
pub struct ConsumedOAuthState {
    pub user_id: i64,
    pub account_id: Option<Uuid>,
    pub pkce_verifier: String,
    pub target: OAuthClientTarget,
}

/// Reason a bookmark sync run was initiated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncTrigger {
    Initial,
    Manual,
    Scheduled,
}

impl SyncTrigger {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Initial => "initial",
            Self::Manual => "manual",
            Self::Scheduled => "scheduled",
        }
    }
}

/// Summary returned after an X bookmark sync completes.
#[derive(Debug, Clone)]
pub struct XSyncOutcome {
    pub batch_id: Uuid,
    pub fetched_items: usize,
    pub new_items: usize,
    pub imported_collections: usize,
}

/// Structured errors returned by X integration operations.
#[derive(Debug)]
pub enum XSyncError {
    NotConnected,
    ReauthRequired(String),
    AlreadyInProgress,
    CooldownActive {
        next_manual_sync_at: DateTime<Utc>,
    },
    InvalidOAuthState,
    AccountAlreadyConnectedElsewhere(String),
    Api(XApiError),
    Crypto(String),
    Database(sqlx::Error),
}

impl fmt::Display for XSyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotConnected => write!(f, "No X account is connected"),
            Self::ReauthRequired(msg) => {
                write!(f, "Your X connection expired. Reconnect X to continue: {msg}")
            }
            Self::AlreadyInProgress => write!(f, "An X bookmark sync is already in progress"),
            Self::CooldownActive {
                next_manual_sync_at,
            } => write!(
                f,
                "Manual X sync is limited to once every 24 hours. Next sync available on {}.",
                next_manual_sync_at.format("%b %-d at %H:%M UTC")
            ),
            Self::InvalidOAuthState => {
                write!(f, "The X authorization session expired or is invalid. Please try again.")
            }
            Self::AccountAlreadyConnectedElsewhere(msg) => f.write_str(msg),
            Self::Api(error) => write!(f, "{error}"),
            Self::Crypto(msg) => write!(f, "Token encryption error: {msg}"),
            Self::Database(error) => write!(f, "Database error: {error}"),
        }
    }
}

impl std::error::Error for XSyncError {}

impl From<sqlx::Error> for XSyncError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

#[derive(sqlx::FromRow)]
struct ConnectionRow {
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
    last_batch_id: Option<Uuid>,
    updated_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct ConsumedOAuthStateRow {
    user_id: i64,
    platform_account_id: Option<Uuid>,
    pkce_verifier: String,
    client_type: String,
    redirect_uri: Option<String>,
}

/// Starts an X OAuth 2.0 PKCE handshake for `(user_id, account_id)` and returns the X
/// authorization URL.
pub async fn start_oauth_connect(
    pool: &PgPool,
    client: &XApiClient,
    user_id: i64,
    account_id: Uuid,
    target: &OAuthClientTarget,
) -> Result<String, XSyncError> {
    let state = generate_oauth_state();
    let (pkce_verifier, code_challenge) = generate_pkce_pair();
    let expires_at = Utc::now() + Duration::minutes(OAUTH_STATE_TTL_MINUTES);

    // Opportunistically prune expired OAuth handshakes to keep the table compact.
    let _ = sqlx::query("DELETE FROM platform_oauth_states WHERE expires_at <= NOW()")
        .execute(pool)
        .await;

    sqlx::query(
        r#"
        INSERT INTO platform_oauth_states (
            state, user_id, platform, platform_account_id, pkce_verifier, client_type, redirect_uri, expires_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&state)
    .bind(user_id)
    .bind(PLATFORM_X)
    .bind(account_id)
    .bind(&pkce_verifier)
    .bind(target.client_type_str())
    .bind(target.redirect_uri_str())
    .bind(expires_at)
    .execute(pool)
    .await?;

    client
        .build_authorize_url(&state, &code_challenge)
        .map_err(XSyncError::Api)
}

/// Consumes an in-flight OAuth state row (e.g. when X returns `error=access_denied`) so error
/// redirects still return to the originating web or mobile client and target account slot.
pub async fn consume_oauth_state_target(
    pool: &PgPool,
    state: &str,
) -> Result<Option<(OAuthClientTarget, Option<Uuid>)>, XSyncError> {
    let row: Option<(String, Option<String>, Option<Uuid>)> = sqlx::query_as(
        r#"
        DELETE FROM platform_oauth_states
        WHERE state = $1
          AND platform = $2
        RETURNING client_type, redirect_uri, platform_account_id
        "#,
    )
    .bind(state)
    .bind(PLATFORM_X)
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|(client_type, redirect_uri, account_id)| {
        (
            OAuthClientTarget::from_db_columns(&client_type, redirect_uri),
            account_id,
        )
    }))
}

/// Consumes a valid, unexpired single-use PKCE `state` row without requiring browser cookies
/// (supporting mobile `ASWebAuthenticationSession` / Chrome Custom Tabs alongside web).
pub async fn consume_oauth_state(
    pool: &PgPool,
    state: &str,
) -> Result<ConsumedOAuthState, XSyncError> {
    let row: Option<ConsumedOAuthStateRow> = sqlx::query_as(
        r#"
        DELETE FROM platform_oauth_states
        WHERE state = $1
          AND platform = $2
          AND expires_at > NOW()
        RETURNING user_id, platform_account_id, pkce_verifier, client_type, redirect_uri
        "#,
    )
    .bind(state)
    .bind(PLATFORM_X)
    .fetch_optional(pool)
    .await?;

    let row = row.ok_or(XSyncError::InvalidOAuthState)?;
    let target = OAuthClientTarget::from_db_columns(&row.client_type, row.redirect_uri);
    Ok(ConsumedOAuthState {
        user_id: row.user_id,
        account_id: row.platform_account_id,
        pkce_verifier: row.pkce_verifier,
        target,
    })
}

fn format_duplicate_x_account_message(
    username: Option<&str>,
    other_slot_label: Option<&str>,
) -> String {
    let account_desc = username
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(|u| format!("This X account (@{u})"))
        .unwrap_or_else(|| "This X account".to_owned());
    match other_slot_label.map(str::trim).filter(|l| !l.is_empty()) {
        Some(label) => format!(
            "{account_desc} is already connected to your '{label}' slot. Switch accounts on X and try again."
        ),
        None => format!(
            "{account_desc} is already connected to your other slot. Switch accounts on X and try again."
        ),
    }
}

/// Exchanges the OAuth 2.0 authorization code for tokens and persists the X connection strictly
/// under `(user_id, account_id)`, rejecting attempts to attach the same external X account to both
/// `main` and `alt` slots.
pub async fn complete_oauth_callback_for_account(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    account_id: Uuid,
    code: &str,
    pkce_verifier: &str,
    client_type: &str,
) -> Result<(), XSyncError> {
    let tokens = client
        .exchange_code(code, pkce_verifier)
        .await
        .map_err(XSyncError::Api)?;
    let me = client
        .fetch_me(&tokens.access_token)
        .await
        .map_err(XSyncError::Api)?;

    // Reject connecting the exact same external X account to a sibling slot with a clear message.
    let conflicting_label: Option<String> = sqlx::query_scalar(
        r#"
        SELECT pa.label
        FROM platform_connections pc
        JOIN platform_accounts pa ON pa.id = pc.platform_account_id
        WHERE pc.user_id = $1
          AND pc.platform = $2
          AND pc.external_user_id = $3
          AND pc.platform_account_id <> $4
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(PLATFORM_X)
    .bind(&me.id)
    .bind(account_id)
    .fetch_optional(pool)
    .await?;

    if let Some(other_label) = conflicting_label {
        return Err(XSyncError::AccountAlreadyConnectedElsewhere(
            format_duplicate_x_account_message(me.username.as_deref(), Some(&other_label)),
        ));
    }

    let encrypted_access = cipher
        .encrypt(&tokens.access_token)
        .map_err(|error| XSyncError::Crypto(error.to_string()))?;
    let encrypted_refresh = tokens
        .refresh_token
        .as_deref()
        .map(|raw| cipher.encrypt(raw))
        .transpose()
        .map_err(|error| XSyncError::Crypto(error.to_string()))?;

    let token_expires_at = tokens
        .expires_in
        .map(|secs| Utc::now() + Duration::seconds(secs.max(0)));
    let next_scheduled_sync_at =
        Utc::now() + Duration::days(client.config().auto_sync_interval_days);

    let upsert_result = sqlx::query(
        r#"
        INSERT INTO platform_connections (
            id, user_id, platform, platform_account_id, external_user_id, external_username, external_display_name,
            access_token_encrypted, refresh_token_encrypted, token_expires_at, scope,
            status, next_scheduled_sync_at, sync_in_progress, last_sync_error, updated_at
        )
        VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11,
            'connected', $12, FALSE, NULL, NOW()
        )
        ON CONFLICT (platform_account_id) DO UPDATE
        SET external_user_id = EXCLUDED.external_user_id,
            external_username = EXCLUDED.external_username,
            external_display_name = EXCLUDED.external_display_name,
            access_token_encrypted = EXCLUDED.access_token_encrypted,
            refresh_token_encrypted = COALESCE(EXCLUDED.refresh_token_encrypted, platform_connections.refresh_token_encrypted),
            token_expires_at = EXCLUDED.token_expires_at,
            scope = EXCLUDED.scope,
            status = 'connected',
            next_scheduled_sync_at = COALESCE(platform_connections.next_scheduled_sync_at, EXCLUDED.next_scheduled_sync_at),
            sync_in_progress = FALSE,
            last_sync_error = NULL,
            updated_at = NOW()
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(PLATFORM_X)
    .bind(account_id)
    .bind(&me.id)
    .bind(me.username.as_deref())
    .bind(me.name.as_deref())
    .bind(&encrypted_access)
    .bind(encrypted_refresh.as_deref())
    .bind(token_expires_at)
    .bind(tokens.scope.as_deref())
    .bind(next_scheduled_sync_at)
    .execute(pool)
    .await;

    if let Err(error) = upsert_result {
        if let sqlx::Error::Database(ref db_err) = error
            && db_err.code().as_deref() == Some("23505")
        {
            return Err(XSyncError::AccountAlreadyConnectedElsewhere(
                format_duplicate_x_account_message(me.username.as_deref(), None),
            ));
        }
        return Err(XSyncError::Database(error));
    }

    tracing::info!(
        user_id,
        %account_id,
        x_user_id = %me.id,
        x_username = ?me.username,
        client_type,
        "Connected X account via OAuth 2.0 PKCE"
    );

    Ok(())
}

/// Returns the user's current X connection status, saved-item count, and sync cooldown windows
/// strictly for `account`.
pub async fn get_connection_status(
    pool: &PgPool,
    user_id: i64,
    account: &ResolvedPlatformAccount,
    configured: bool,
    auto_sync_interval_days: i64,
    manual_sync_cooldown_hours: i64,
) -> Result<XConnectionStatusResponse, sqlx::Error> {
    let total_saved_items: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM saved_items WHERE user_id = $1 AND platform_account_id = $2",
    )
    .bind(user_id)
    .bind(account.id)
    .fetch_one(pool)
    .await?;

    let row = sqlx::query_as::<_, ConnectionRow>(
        r#"
        SELECT external_user_id, external_username, external_display_name,
               access_token_encrypted, refresh_token_encrypted, token_expires_at,
               status, last_synced_at, last_manual_sync_at, next_scheduled_sync_at,
               sync_in_progress, last_sync_error, last_batch_id, updated_at
        FROM platform_connections
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account.id)
    .fetch_optional(pool)
    .await?;

    let Some(conn) = row else {
        return Ok(XConnectionStatusResponse {
            account_id: account.id,
            account_slot: account.slot.clone(),
            account_label: account.label.clone(),
            configured,
            connected: false,
            status: None,
            x_user_id: None,
            x_username: None,
            x_display_name: None,
            sync_in_progress: false,
            last_synced_at: None,
            last_manual_sync_at: None,
            next_manual_sync_at: None,
            next_scheduled_sync_at: None,
            can_manual_sync: false,
            last_sync_error: None,
            last_batch_id: None,
            total_saved_items,
            auto_sync_interval_days,
            manual_sync_cooldown_hours,
        });
    };

    let now = Utc::now();
    let sync_in_progress = conn.sync_in_progress
        && conn.updated_at > now - Duration::minutes(STALE_SYNC_LOCK_MINUTES);
    let next_manual_sync_at = conn
        .last_manual_sync_at
        .map(|ts| ts + Duration::hours(manual_sync_cooldown_hours));
    let cooldown_passed = next_manual_sync_at.is_none_or(|ts| now >= ts);
    let can_manual_sync =
        configured && conn.status != "reauth_required" && !sync_in_progress && cooldown_passed;

    Ok(XConnectionStatusResponse {
        account_id: account.id,
        account_slot: account.slot.clone(),
        account_label: account.label.clone(),
        configured,
        connected: true,
        status: Some(conn.status),
        x_user_id: Some(conn.external_user_id),
        x_username: conn.external_username,
        x_display_name: conn.external_display_name,
        sync_in_progress,
        last_synced_at: conn.last_synced_at,
        last_manual_sync_at: conn.last_manual_sync_at,
        next_manual_sync_at,
        next_scheduled_sync_at: conn.next_scheduled_sync_at,
        can_manual_sync,
        last_sync_error: conn.last_sync_error,
        last_batch_id: conn.last_batch_id,
        total_saved_items,
        auto_sync_interval_days,
        manual_sync_cooldown_hours,
    })
}

/// Disconnects the specified X platform account while preserving already-synced bookmarks locally.
pub async fn disconnect_x(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let _ = sqlx::query(
        "DELETE FROM platform_oauth_states WHERE user_id = $1 AND platform = $2 AND platform_account_id = $3",
    )
    .bind(user_id)
    .bind(PLATFORM_X)
    .bind(account_id)
    .execute(pool)
    .await;

    let result = sqlx::query(
        "DELETE FROM platform_connections WHERE user_id = $1 AND platform_account_id = $2",
    )
    .bind(user_id)
    .bind(account_id)
    .execute(pool)
    .await?;

    Ok(result.rows_affected() > 0)
}

/// Runs a full (initial) or incremental (manual/scheduled) X bookmark sync for `(user_id, account_id)`.
///
/// Enforces:
/// - Single active sync per account (preventing concurrent single-use refresh token rotation races).
/// - 24-hour cooldown on successful manual syncs (failures do not burn the cooldown).
/// - 14-day scheduled cadence reset whenever an initial or manual sync succeeds.
/// - Best-effort X Premium folder import that degrades cleanly for non-Premium accounts.
pub async fn sync_user_bookmarks(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    account_id: Uuid,
    trigger: SyncTrigger,
) -> Result<XSyncOutcome, XSyncError> {
    let claimed = claim_sync_slot(pool, client, user_id, account_id, trigger).await?;
    let batch_id = create_x_batch(pool, user_id, account_id, trigger).await?;

    let outcome = execute_claimed_sync(
        pool,
        client,
        cipher,
        user_id,
        account_id,
        batch_id,
        trigger,
        claimed,
    )
    .await;

    match outcome {
        Ok(result) => {
            finalize_successful_sync(pool, client, user_id, account_id, batch_id, trigger).await?;
            tracing::info!(
                user_id,
                %account_id,
                %batch_id,
                trigger = trigger.as_str(),
                fetched_items = result.fetched_items,
                new_items = result.new_items,
                imported_collections = result.imported_collections,
                "Completed X bookmark sync"
            );
            Ok(result)
        }
        Err(error) => {
            let reauth = matches!(
                error,
                XSyncError::ReauthRequired(_) | XSyncError::Api(XApiError::InvalidGrant(_))
            );
            let message = error.to_string();
            tracing::warn!(
                user_id,
                %account_id,
                %batch_id,
                trigger = trigger.as_str(),
                reauth,
                error = %message,
                "X bookmark sync failed"
            );
            let _ =
                finalize_failed_sync(pool, user_id, account_id, batch_id, &message, reauth).await;
            Err(error)
        }
    }
}

/// Atomically claims `sync_in_progress` for `(user_id, account_id)` and validates cooldown rules.
async fn claim_sync_slot(
    pool: &PgPool,
    client: &XApiClient,
    user_id: i64,
    account_id: Uuid,
    trigger: SyncTrigger,
) -> Result<ConnectionRow, XSyncError> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query_as::<_, ConnectionRow>(
        r#"
        SELECT external_user_id, external_username, external_display_name,
               access_token_encrypted, refresh_token_encrypted, token_expires_at,
               status, last_synced_at, last_manual_sync_at, next_scheduled_sync_at,
               sync_in_progress, last_sync_error, last_batch_id, updated_at
        FROM platform_connections
        WHERE user_id = $1 AND platform_account_id = $2
        FOR UPDATE
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(XSyncError::NotConnected)?;

    let now = Utc::now();
    if row.status == "reauth_required" {
        return Err(XSyncError::ReauthRequired(
            row.last_sync_error
                .unwrap_or_else(|| "OAuth token needs to be re-authorized".to_owned()),
        ));
    }

    if row.sync_in_progress && row.updated_at > now - Duration::minutes(STALE_SYNC_LOCK_MINUTES) {
        return Err(XSyncError::AlreadyInProgress);
    }

    if trigger == SyncTrigger::Manual {
        if let Some(last_manual) = row.last_manual_sync_at {
            let next_allowed =
                last_manual + Duration::hours(client.config().manual_sync_cooldown_hours);
            if now < next_allowed {
                return Err(XSyncError::CooldownActive {
                    next_manual_sync_at: next_allowed,
                });
            }
        }
    }

    sqlx::query(
        r#"
        UPDATE platform_connections
        SET sync_in_progress = TRUE,
            updated_at = NOW()
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(row)
}

async fn create_x_batch(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    trigger: SyncTrigger,
) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO import_batches (id, user_id, platform, platform_account_id, status, trigger_source)
        VALUES ($1, $2, $3, $4, 'processing', $5)
        "#,
    )
    .bind(id)
    .bind(user_id)
    .bind(PLATFORM_X)
    .bind(account_id)
    .bind(trigger.as_str())
    .execute(pool)
    .await?;
    Ok(id)
}

#[allow(clippy::too_many_arguments)]
async fn execute_claimed_sync(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    trigger: SyncTrigger,
    mut conn: ConnectionRow,
) -> Result<XSyncOutcome, XSyncError> {
    let mut access_token =
        ensure_fresh_access_token(pool, client, cipher, user_id, account_id, &mut conn).await?;

    // Load known tweet IDs strictly for THIS account so incremental syncs never early-stop on a
    // sibling slot's bookmarks.
    let existing_ids: HashSet<String> = sqlx::query_scalar(
        "SELECT identity_key FROM saved_items WHERE user_id = $1 AND platform_account_id = $2",
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect();

    let incremental = trigger != SyncTrigger::Initial && !existing_ids.is_empty();
    let sync_started_at = Utc::now();

    let mut normalized_items: Vec<NormalizedXBookmark> = Vec::new();
    let mut seen_in_run: HashSet<String> = HashSet::new();
    let mut pagination_token: Option<String> = None;
    let mut consecutive_known: usize = 0;

    for page_idx in 0..MAX_BOOKMARK_PAGES {
        let page_size = if incremental && page_idx == 0 {
            INCREMENTAL_FIRST_PAGE_SIZE
        } else {
            INITIAL_PAGE_SIZE
        };

        let response = match client
            .fetch_bookmarks_page(
                &access_token,
                &conn.external_user_id,
                pagination_token.as_deref(),
                page_size,
            )
            .await
        {
            Ok(resp) => resp,
            Err(XApiError::Unauthorized(_)) => {
                // Access token may have been invalidated server-side; rotate once and retry.
                access_token = force_refresh_access_token(
                    pool,
                    client,
                    cipher,
                    user_id,
                    account_id,
                    &mut conn,
                )
                .await?;
                client
                    .fetch_bookmarks_page(
                        &access_token,
                        &conn.external_user_id,
                        pagination_token.as_deref(),
                        page_size,
                    )
                    .await
                    .map_err(XSyncError::Api)?
            }
            Err(error) => return Err(XSyncError::Api(error)),
        };

        let tweets = response.data.unwrap_or_default();
        if tweets.is_empty() {
            break;
        }

        let includes = response.includes.unwrap_or_default();
        let users_by_id: HashMap<&str, _> = includes
            .users
            .iter()
            .map(|user| (user.id.as_str(), user))
            .collect();
        let media_by_key: HashMap<&str, _> = includes
            .media
            .iter()
            .map(|media| (media.media_key.as_str(), media))
            .collect();

        let mut hit_known_boundary = false;
        for tweet in &tweets {
            if !seen_in_run.insert(tweet.id.clone()) {
                continue;
            }
            let position_offset_ms = i64::try_from(normalized_items.len()).unwrap_or(0);
            let saved_at = sync_started_at - Duration::milliseconds(position_offset_ms);
            let item = normalize_tweet(tweet, &users_by_id, &media_by_key, saved_at);
            normalized_items.push(item);

            if incremental {
                if existing_ids.contains(&tweet.id) {
                    consecutive_known += 1;
                    if consecutive_known >= CONSECUTIVE_KNOWN_STOP_THRESHOLD {
                        hit_known_boundary = true;
                        break;
                    }
                } else {
                    consecutive_known = 0;
                }
            }
        }

        if hit_known_boundary {
            break;
        }

        pagination_token = response.meta.and_then(|meta| meta.next_token);
        if pagination_token.is_none() {
            break;
        }
    }

    let fetched_items = normalized_items.len();
    let new_items = normalized_items
        .iter()
        .filter(|item| !existing_ids.contains(&item.tweet_id))
        .count();

    // Best-effort X Premium folder fetch. Non-Premium accounts return None/empty and never fail.
    let folder_assignments =
        fetch_optional_folders(client, &access_token, &conn.external_user_id).await;

    let imported_collections = persist_x_sync(
        pool,
        user_id,
        account_id,
        batch_id,
        &normalized_items,
        &folder_assignments,
    )
    .await?;

    Ok(XSyncOutcome {
        batch_id,
        fetched_items,
        new_items,
        imported_collections,
    })
}

async fn ensure_fresh_access_token(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    account_id: Uuid,
    conn: &mut ConnectionRow,
) -> Result<String, XSyncError> {
    let needs_refresh = conn
        .token_expires_at
        .is_none_or(|exp| exp <= Utc::now() + Duration::seconds(TOKEN_REFRESH_BUFFER_SECS));

    if !needs_refresh {
        return cipher
            .decrypt(&conn.access_token_encrypted)
            .map_err(|error| XSyncError::Crypto(error.to_string()));
    }

    if conn.refresh_token_encrypted.is_none() {
        // Fall back to existing access token if no refresh token was granted.
        return cipher
            .decrypt(&conn.access_token_encrypted)
            .map_err(|error| XSyncError::Crypto(error.to_string()));
    }

    force_refresh_access_token(pool, client, cipher, user_id, account_id, conn).await
}

async fn force_refresh_access_token(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    user_id: i64,
    account_id: Uuid,
    conn: &mut ConnectionRow,
) -> Result<String, XSyncError> {
    let encrypted_refresh = conn
        .refresh_token_encrypted
        .as_deref()
        .ok_or_else(|| XSyncError::ReauthRequired("No refresh token available".to_owned()))?;
    let refresh_token = cipher
        .decrypt(encrypted_refresh)
        .map_err(|error| XSyncError::Crypto(error.to_string()))?;

    let refreshed = client
        .refresh_access_token(&refresh_token)
        .await
        .map_err(|error| match error {
            XApiError::InvalidGrant(msg) | XApiError::Unauthorized(msg) => {
                XSyncError::ReauthRequired(msg)
            }
            other => XSyncError::Api(other),
        })?;

    let new_encrypted_access = cipher
        .encrypt(&refreshed.access_token)
        .map_err(|error| XSyncError::Crypto(error.to_string()))?;
    let new_encrypted_refresh = refreshed
        .refresh_token
        .as_deref()
        .map(|raw| cipher.encrypt(raw))
        .transpose()
        .map_err(|error| XSyncError::Crypto(error.to_string()))?;
    let new_expires_at = refreshed
        .expires_in
        .map(|secs| Utc::now() + Duration::seconds(secs.max(0)));

    // Immediately persist rotated refresh token scoped to this account_id so a crash mid-sync
    // never loses single-use state or clobbers a sibling account's token.
    sqlx::query(
        r#"
        UPDATE platform_connections
        SET access_token_encrypted = $3,
            refresh_token_encrypted = COALESCE($4, refresh_token_encrypted),
            token_expires_at = $5,
            scope = COALESCE($6, scope),
            status = 'connected',
            updated_at = NOW()
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(&new_encrypted_access)
    .bind(new_encrypted_refresh.as_deref())
    .bind(new_expires_at)
    .bind(refreshed.scope.as_deref())
    .execute(pool)
    .await?;

    conn.access_token_encrypted = new_encrypted_access;
    if new_encrypted_refresh.is_some() {
        conn.refresh_token_encrypted = new_encrypted_refresh;
    }
    conn.token_expires_at = new_expires_at;

    Ok(refreshed.access_token)
}

async fn fetch_optional_folders(
    client: &XApiClient,
    access_token: &str,
    x_user_id: &str,
) -> Vec<(XBookmarkFolder, Vec<String>)> {
    let folders = match client
        .fetch_bookmark_folders_best_effort(access_token, x_user_id)
        .await
    {
        Ok(Some(folders)) if !folders.is_empty() => folders,
        Ok(_) => return Vec::new(),
        Err(error) => {
            tracing::info!(
                x_user_id,
                error = %error,
                "Skipping optional X bookmark folder sync"
            );
            return Vec::new();
        }
    };

    let mut result = Vec::with_capacity(folders.len());
    for folder in folders {
        match client
            .fetch_folder_tweet_ids_best_effort(access_token, x_user_id, &folder.id)
            .await
        {
            Ok(tweet_ids) => result.push((folder, tweet_ids)),
            Err(error) => {
                tracing::warn!(
                    x_user_id,
                    folder_id = %folder.id,
                    error = %error,
                    "Could not fetch tweet IDs for X bookmark folder; continuing sync"
                );
            }
        }
    }
    result
}

/// Persists normalized X bookmarks, optional Premium folders, and updates the import batch record.
///
/// Existing `saved_at` timestamps and `source = 'manual'` collection memberships are preserved
/// across syncs so user organization in Saves Central is never overwritten.
async fn persist_x_sync(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    items: &[NormalizedXBookmark],
    folder_assignments: &[(XBookmarkFolder, Vec<String>)],
) -> Result<usize, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let lock_key = account_collections_lock_key(PLATFORM_X, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    for chunk in items.chunks(ITEM_UPSERT_CHUNK_SIZE) {
        upsert_x_items_chunk(&mut tx, user_id, account_id, chunk).await?;
    }

    let mut imported_collections = 0usize;
    if !folder_assignments.is_empty() {
        let all_x_items: HashMap<String, Uuid> = sqlx::query_as(
            "SELECT identity_key, id FROM saved_items WHERE user_id = $1 AND platform_account_id = $2",
        )
        .bind(user_id)
        .bind(account_id)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();

        for (folder, tweet_ids) in folder_assignments {
            let folder_name = folder.name.trim();
            if folder_name.is_empty() {
                continue;
            }
            let collection_id: Uuid = sqlx::query_scalar(
                r#"
                INSERT INTO collections (
                    id, user_id, platform, platform_account_id, name, source, source_name, raw_data, updated_at
                )
                VALUES ($1, $2, $3, $4, $5, 'import', $5, $6, NOW())
                ON CONFLICT (user_id, platform_account_id, name) DO UPDATE
                SET source = 'import',
                    source_name = EXCLUDED.source_name,
                    raw_data = EXCLUDED.raw_data,
                    updated_at = NOW()
                RETURNING id
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(user_id)
            .bind(PLATFORM_X)
            .bind(account_id)
            .bind(folder_name)
            .bind(json!({ "folder_id": folder.id, "name": folder_name }))
            .fetch_one(&mut *tx)
            .await?;

            imported_collections += 1;

            let matching_item_ids: Vec<Uuid> = tweet_ids
                .iter()
                .filter_map(|tweet_id| all_x_items.get(tweet_id).copied())
                .collect();

            if !matching_item_ids.is_empty() {
                sqlx::query(
                    r#"
                    INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
                    SELECT item_id, $1, 'import'
                    FROM unnest($2::uuid[]) AS item_id
                    ON CONFLICT (saved_item_id, collection_id) DO UPDATE
                    SET source = 'import'
                    "#,
                )
                .bind(collection_id)
                .bind(&matching_item_ids)
                .execute(&mut *tx)
                .await?;
            }
        }
    }

    let total_items = i32::try_from(items.len()).unwrap_or(i32::MAX);
    let total_collections = i32::try_from(imported_collections).unwrap_or(i32::MAX);

    sqlx::query(
        r#"
        UPDATE import_batches
        SET status = 'completed',
            total_items = $3,
            total_collections = $4,
            imported_items = $3,
            imported_collections = $4,
            completed_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(batch_id)
    .bind(user_id)
    .bind(total_items)
    .bind(total_collections)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(imported_collections)
}

async fn upsert_x_items_chunk(
    tx: &mut Transaction<'_, Postgres>,
    user_id: i64,
    account_id: Uuid,
    chunk: &[NormalizedXBookmark],
) -> Result<(), sqlx::Error> {
    let len = chunk.len();
    let mut ids = Vec::with_capacity(len);
    let mut identity_keys = Vec::with_capacity(len);
    let mut external_ids: Vec<Option<String>> = Vec::with_capacity(len);
    let mut urls = Vec::with_capacity(len);
    let mut canonical_urls = Vec::with_capacity(len);
    let mut captions: Vec<Option<String>> = Vec::with_capacity(len);
    let mut hashtags_json: Vec<Value> = Vec::with_capacity(len);
    let mut owner_names: Vec<Option<String>> = Vec::with_capacity(len);
    let mut owner_usernames: Vec<Option<String>> = Vec::with_capacity(len);
    let mut owner_urls: Vec<Option<String>> = Vec::with_capacity(len);
    let mut saved_ats: Vec<DateTime<Utc>> = Vec::with_capacity(len);
    let mut raw_datas: Vec<Value> = Vec::with_capacity(len);

    for item in chunk {
        ids.push(Uuid::new_v4());
        identity_keys.push(item.tweet_id.clone());
        external_ids.push(Some(item.tweet_id.clone()));
        urls.push(item.url.clone());
        canonical_urls.push(item.canonical_url.clone());
        captions.push(item.caption.clone());
        hashtags_json.push(Value::Array(
            item.hashtags.iter().cloned().map(Value::String).collect(),
        ));
        owner_names.push(item.owner_name.clone());
        owner_usernames.push(item.owner_username.clone());
        owner_urls.push(item.owner_url.clone());
        saved_ats.push(item.saved_at);
        raw_datas.push(item.raw_data.clone());
    }

    sqlx::query(
        r#"
        INSERT INTO saved_items (
            id, user_id, platform, platform_account_id, identity_key, external_id, url, canonical_url,
            caption, title, hashtags, owner_name, owner_username, owner_url,
            saved_at, raw_data
        )
        SELECT
            v.id,
            $1,
            'x',
            $2,
            v.identity_key,
            v.external_id,
            v.url,
            v.canonical_url,
            v.caption,
            NULL,
            COALESCE(ARRAY(SELECT jsonb_array_elements_text(v.hashtags_json)), '{}'::text[]),
            v.owner_name,
            v.owner_username,
            v.owner_url,
            v.saved_at,
            v.raw_data
        FROM UNNEST(
            $3::uuid[],
            $4::text[],
            $5::text[],
            $6::text[],
            $7::text[],
            $8::text[],
            $9::jsonb[],
            $10::text[],
            $11::text[],
            $12::text[],
            $13::timestamptz[],
            $14::jsonb[]
        ) AS v(
            id, identity_key, external_id, url, canonical_url,
            caption, hashtags_json, owner_name, owner_username,
            owner_url, saved_at, raw_data
        )
        ON CONFLICT (user_id, platform_account_id, identity_key) DO UPDATE
        SET external_id = COALESCE(EXCLUDED.external_id, saved_items.external_id),
            url = EXCLUDED.url,
            canonical_url = EXCLUDED.canonical_url,
            caption = COALESCE(EXCLUDED.caption, saved_items.caption),
            hashtags = CASE
                WHEN cardinality(EXCLUDED.hashtags) > 0 THEN EXCLUDED.hashtags
                ELSE saved_items.hashtags
            END,
            owner_name = COALESCE(EXCLUDED.owner_name, saved_items.owner_name),
            owner_username = COALESCE(EXCLUDED.owner_username, saved_items.owner_username),
            owner_url = COALESCE(EXCLUDED.owner_url, saved_items.owner_url),
            saved_at = COALESCE(saved_items.saved_at, EXCLUDED.saved_at),
            raw_data = EXCLUDED.raw_data,
            updated_at = NOW()
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(&ids)
    .bind(&identity_keys)
    .bind(&external_ids)
    .bind(&urls)
    .bind(&canonical_urls)
    .bind(&captions)
    .bind(&hashtags_json)
    .bind(&owner_names)
    .bind(&owner_usernames)
    .bind(&owner_urls)
    .bind(&saved_ats)
    .bind(&raw_datas)
    .execute(&mut **tx)
    .await?;

    Ok(())
}

async fn finalize_successful_sync(
    pool: &PgPool,
    client: &XApiClient,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    trigger: SyncTrigger,
) -> Result<(), sqlx::Error> {
    let now = Utc::now();
    let next_scheduled = now + Duration::days(client.config().auto_sync_interval_days);
    let update_manual_clock = matches!(trigger, SyncTrigger::Initial | SyncTrigger::Manual);

    sqlx::query(
        r#"
        UPDATE platform_connections
        SET status = 'connected',
            sync_in_progress = FALSE,
            last_synced_at = $3,
            last_manual_sync_at = CASE WHEN $4 THEN $3 ELSE last_manual_sync_at END,
            next_scheduled_sync_at = $5,
            last_sync_error = NULL,
            last_batch_id = $6,
            updated_at = NOW()
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(now)
    .bind(update_manual_clock)
    .bind(next_scheduled)
    .bind(batch_id)
    .execute(pool)
    .await?;

    Ok(())
}

async fn finalize_failed_sync(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    message: &str,
    reauth_required: bool,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        UPDATE import_batches
        SET status = 'failed',
            error_message = $3,
            completed_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(batch_id)
    .bind(user_id)
    .bind(message)
    .execute(pool)
    .await?;

    let next_status = if reauth_required {
        "reauth_required"
    } else {
        "error"
    };
    let retry_at = if reauth_required {
        None
    } else {
        Some(Utc::now() + Duration::hours(SCHEDULED_ERROR_RETRY_HOURS))
    };

    // Note: `last_manual_sync_at` is intentionally untouched so failed syncs do not burn the 24h cooldown.
    sqlx::query(
        r#"
        UPDATE platform_connections
        SET status = $3,
            sync_in_progress = FALSE,
            next_scheduled_sync_at = $4,
            last_sync_error = $5,
            last_batch_id = $6,
            updated_at = NOW()
        WHERE user_id = $1 AND platform_account_id = $2
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(next_status)
    .bind(retry_at)
    .bind(message)
    .bind(batch_id)
    .execute(pool)
    .await?;

    Ok(())
}

/// Spawns a background Tokio task that periodically checks for X connections whose 14-day
/// `next_scheduled_sync_at` has elapsed and runs incremental syncs sequentially.
pub fn spawn_x_sync_worker(
    pool: PgPool,
    client: XApiClient,
    cipher: TokenCipher,
    billing: BillingService,
) {
    let poll_seconds = client.config().worker_poll_seconds;
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(poll_seconds));
        // Skip the immediate startup tick so booting the server does not fire API calls right away.
        interval.tick().await;

        tracing::info!(
            poll_seconds,
            auto_sync_interval_days = client.config().auto_sync_interval_days,
            "Started periodic X bookmark sync worker"
        );

        loop {
            interval.tick().await;
            if let Err(error) = run_due_scheduled_syncs(&pool, &client, &cipher, &billing).await {
                tracing::error!(error = %error, "Periodic X sync scan failed");
            }
        }
    });
}

async fn run_due_scheduled_syncs(
    pool: &PgPool,
    client: &XApiClient,
    cipher: &TokenCipher,
    billing: &BillingService,
) -> Result<(), sqlx::Error> {
    let due_connections: Vec<(i64, Uuid, String)> = sqlx::query_as(
        r#"
        SELECT pc.user_id, pc.platform_account_id, pa.slot
        FROM platform_connections pc
        JOIN platform_accounts pa ON pa.id = pc.platform_account_id
        WHERE pc.platform = $1
          AND pc.status IN ('connected', 'error')
          AND pc.sync_in_progress = FALSE
          AND pc.next_scheduled_sync_at IS NOT NULL
          AND pc.next_scheduled_sync_at <= NOW()
        ORDER BY pc.next_scheduled_sync_at ASC
        LIMIT 5
        "#,
    )
    .bind(PLATFORM_X)
    .fetch_all(pool)
    .await?;

    for (user_id, account_id, slot) in due_connections {
        if slot == SLOT_ALT && !billing.is_user_pro(pool, user_id).await.unwrap_or(false) {
            // Defer expired-Pro Alt scheduled syncs by 24h without recording an error so they
            // neither burn X API quota nor starve the LIMIT 5 worker queue.
            let deferred_until = Utc::now() + Duration::hours(24);
            let _ = sqlx::query(
                r#"
                UPDATE platform_connections
                SET next_scheduled_sync_at = $3,
                    updated_at = NOW()
                WHERE user_id = $1 AND platform_account_id = $2
                "#,
            )
            .bind(user_id)
            .bind(account_id)
            .bind(deferred_until)
            .execute(pool)
            .await;
            tracing::debug!(
                user_id,
                %account_id,
                "Deferred scheduled X Alt sync because Pro entitlement is inactive"
            );
            continue;
        }

        match sync_user_bookmarks(
            pool,
            client,
            cipher,
            user_id,
            account_id,
            SyncTrigger::Scheduled,
        )
        .await
        {
            Ok(_) => {}
            Err(XSyncError::AlreadyInProgress) => {}
            Err(error) => {
                tracing::warn!(user_id, %account_id, error = %error, "Scheduled X bookmark sync failed");
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_duplicate_x_account_conflict_messages() {
        assert_eq!(
            format_duplicate_x_account_message(Some("alice"), Some("Main")),
            "This X account (@alice) is already connected to your 'Main' slot. Switch accounts on X and try again."
        );
        assert_eq!(
            format_duplicate_x_account_message(Some("  "), Some("Alt")),
            "This X account is already connected to your 'Alt' slot. Switch accounts on X and try again."
        );
        assert_eq!(
            format_duplicate_x_account_message(Some("bob"), None),
            "This X account (@bob) is already connected to your other slot. Switch accounts on X and try again."
        );
    }
}
