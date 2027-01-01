//! YouTube Data API v3 playlist linking, scoped persistence, cooldown enforcement, and background
//! scheduled sync worker.
//!
//! Unlike Google Takeout CSV imports (which represent a full export snapshot), Data API v3 syncs
//! operate strictly on a single linked playlist's `collections` row and its `source = 'import'`
//! memberships so Takeout playlists (such as Watch Later) and user-created manual collections are
//! never modified or deleted.

use super::{
    client::{
        DEFAULT_MAX_PLAYLIST_PAGES, YouTubeApiError, YouTubeApiPlaylistItem, YouTubeDataApiClient,
        YouTubePlaylistMetadata, youtube_playlist_url,
    },
    model::{youtube_embed_url, youtube_watch_url},
};
use crate::{
    billing::BillingService,
    error::ApiError,
    repositories::platform_accounts::{
        ResolvedPlatformAccount, SLOT_ALT, account_collections_lock_key,
    },
};
use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use std::{
    collections::{HashMap, HashSet},
    fmt,
};
use uuid::Uuid;

const PLATFORM_YOUTUBE: &str = "youtube";
const STALE_SYNC_LOCK_MINUTES: i64 = 30;
const SCHEDULED_ERROR_RETRY_HOURS: i64 = 6;
const ITEM_UPSERT_CHUNK_SIZE: usize = 200;
const MEMBERSHIP_UPSERT_CHUNK_SIZE: usize = 1_000;
const WORKER_BATCH_LIMIT: i64 = 10;

/// Reason a YouTube playlist sync run was initiated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum YouTubeSyncTrigger {
    Initial,
    Manual,
    Scheduled,
}

impl YouTubeSyncTrigger {
    /// Returns the database `import_batches.trigger_source` value for this trigger.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Initial => "initial",
            Self::Manual => "manual",
            Self::Scheduled => "scheduled",
        }
    }
}

/// Public summary of a single linked YouTube playlist and its sync cadence.
#[derive(Debug, Clone, Serialize)]
pub struct YouTubeSyncedPlaylistResponse {
    pub id: Uuid,
    pub playlist_id: String,
    pub playlist_title: String,
    pub playlist_url: String,
    pub channel_title: Option<String>,
    pub privacy_status: Option<String>,
    pub thumbnail_url: Option<String>,
    pub collection_id: Option<Uuid>,
    pub status: String,
    pub item_count: i32,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub next_scheduled_sync_at: Option<DateTime<Utc>>,
    pub sync_in_progress: bool,
    pub last_sync_error: Option<String>,
    pub can_manual_sync: bool,
    pub next_manual_sync_at: Option<DateTime<Utc>>,
}

/// Aggregate YouTube Data API v3 sync status returned by `GET /api/v1/integrations/youtube/status`.
#[derive(Debug, Clone, Serialize)]
pub struct YouTubeSyncStatusResponse {
    pub account_id: Uuid,
    pub account_slot: String,
    pub account_label: String,
    pub configured: bool,
    pub connected: bool,
    pub status: String,
    pub playlist_count: usize,
    pub playlists: Vec<YouTubeSyncedPlaylistResponse>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub next_scheduled_sync_at: Option<DateTime<Utc>>,
    pub sync_in_progress: bool,
    pub last_sync_error: Option<String>,
    pub can_manual_sync: bool,
    pub next_manual_sync_at: Option<DateTime<Utc>>,
    pub auto_sync_interval_days: i64,
    pub manual_sync_cooldown_hours: i64,
    pub total_saved_items: i64,
}

/// Summary returned after adding or syncing a single linked YouTube playlist.
#[derive(Debug, Clone, Serialize)]
pub struct YouTubePlaylistSyncOutcome {
    pub batch_id: Uuid,
    pub playlist: YouTubeSyncedPlaylistResponse,
    pub fetched_items: usize,
    pub new_items: usize,
    pub status: &'static str,
    #[serde(skip_serializing)]
    pub created: bool,
}

/// Summary returned after syncing all eligible linked YouTube playlists for a user.
#[derive(Debug, Clone, Serialize)]
pub struct YouTubeSyncAllOutcome {
    pub synced_playlists: usize,
    pub fetched_items: usize,
    pub new_items: usize,
    pub status: &'static str,
}

/// Structured errors returned by YouTube playlist sync operations.
#[derive(Debug)]
pub enum YouTubeSyncError {
    NotFound,
    NoPlaylistsLinked,
    AlreadyInProgress,
    CooldownActive {
        next_manual_sync_at: DateTime<Utc>,
    },
    Api(YouTubeApiError),
    Database(sqlx::Error),
}

impl fmt::Display for YouTubeSyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => write!(f, "Linked YouTube playlist was not found"),
            Self::NoPlaylistsLinked => {
                write!(f, "No YouTube playlists are linked for syncing yet")
            }
            Self::AlreadyInProgress => {
                write!(f, "A sync for this YouTube playlist is already in progress")
            }
            Self::CooldownActive {
                next_manual_sync_at,
            } => write!(
                f,
                "Manual YouTube playlist sync is on cooldown. Try again {}.",
                format_cooldown_retry_window(*next_manual_sync_at, Utc::now())
            ),
            Self::Api(error) => write!(f, "{error}"),
            Self::Database(error) => write!(f, "Database error: {error}"),
        }
    }
}

impl std::error::Error for YouTubeSyncError {}

impl From<sqlx::Error> for YouTubeSyncError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<YouTubeApiError> for YouTubeSyncError {
    fn from(error: YouTubeApiError) -> Self {
        Self::Api(error)
    }
}

impl From<YouTubeSyncError> for ApiError {
    fn from(error: YouTubeSyncError) -> Self {
        match error {
            YouTubeSyncError::NotFound | YouTubeSyncError::NoPlaylistsLinked => {
                Self::new(StatusCode::NOT_FOUND, error.to_string())
            }
            YouTubeSyncError::AlreadyInProgress => {
                Self::new(StatusCode::CONFLICT, error.to_string())
            }
            YouTubeSyncError::CooldownActive { .. } => {
                Self::new(StatusCode::TOO_MANY_REQUESTS, error.to_string())
            }
            YouTubeSyncError::Api(api_err) => match api_err {
                YouTubeApiError::InvalidPlaylistInput(_)
                | YouTubeApiError::PrivateSystemPlaylist(_) => {
                    Self::new(StatusCode::BAD_REQUEST, api_err.to_string())
                }
                YouTubeApiError::PlaylistNotAccessible(_) => {
                    Self::new(StatusCode::NOT_FOUND, api_err.to_string())
                }
                YouTubeApiError::QuotaExceeded(_) => {
                    Self::new(StatusCode::TOO_MANY_REQUESTS, api_err.to_string())
                }
                YouTubeApiError::Unauthorized(detail) => {
                    tracing::error!(
                        error = %detail,
                        "YouTube Data API rejected server API key"
                    );
                    Self::new(
                        StatusCode::BAD_GATEWAY,
                        "YouTube playlist sync could not authenticate with YouTube Data API. Check YOUTUBE_API_KEY configuration.",
                    )
                }
                YouTubeApiError::Upstream { .. } | YouTubeApiError::Network(_) => {
                    Self::new(StatusCode::BAD_GATEWAY, api_err.to_string())
                }
            },
            YouTubeSyncError::Database(db_err) => {
                tracing::error!(error = %db_err, "YouTube playlist sync database failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

#[derive(sqlx::FromRow)]
struct SyncedPlaylistRow {
    id: Uuid,
    platform_account_id: Uuid,
    playlist_id: String,
    playlist_title: String,
    channel_title: Option<String>,
    privacy_status: Option<String>,
    thumbnail_url: Option<String>,
    collection_id: Option<Uuid>,
    status: String,
    item_count: i32,
    last_synced_at: Option<DateTime<Utc>>,
    last_manual_sync_at: Option<DateTime<Utc>>,
    next_scheduled_sync_at: Option<DateTime<Utc>>,
    sync_in_progress: bool,
    last_sync_error: Option<String>,
    updated_at: DateTime<Utc>,
}

impl SyncedPlaylistRow {
    fn into_response(
        self,
        configured: bool,
        manual_sync_cooldown_hours: i64,
        now: DateTime<Utc>,
    ) -> YouTubeSyncedPlaylistResponse {
        let sync_in_progress = self.sync_in_progress
            && self.updated_at > now - Duration::minutes(STALE_SYNC_LOCK_MINUTES);
        let next_manual_sync_at = self
            .last_manual_sync_at
            .map(|ts| ts + Duration::hours(manual_sync_cooldown_hours));
        let cooldown_passed = next_manual_sync_at.is_none_or(|ts| now >= ts);
        let can_manual_sync = configured && !sync_in_progress && cooldown_passed;

        let playlist_url = youtube_playlist_url(&self.playlist_id);

        YouTubeSyncedPlaylistResponse {
            id: self.id,
            playlist_id: self.playlist_id,
            playlist_title: self.playlist_title,
            playlist_url,
            channel_title: self.channel_title,
            privacy_status: self.privacy_status,
            thumbnail_url: self.thumbnail_url,
            collection_id: self.collection_id,
            status: self.status,
            item_count: self.item_count,
            last_synced_at: self.last_synced_at,
            next_scheduled_sync_at: self.next_scheduled_sync_at,
            sync_in_progress,
            last_sync_error: self.last_sync_error,
            can_manual_sync,
            next_manual_sync_at,
        }
    }
}

/// Formats a cooldown timestamp as a human-friendly relative + UTC window without raw RFC3339
/// fractional seconds (e.g. `"in 56 minutes (Dec 28 at 20:17 UTC)"`).
fn format_cooldown_retry_window(target: DateTime<Utc>, now: DateTime<Utc>) -> String {
    let remaining_secs = (target - now).num_seconds().max(0);
    let total_mins = (remaining_secs + 59) / 60;
    let relative = if total_mins <= 1 {
        "in less than a minute".to_owned()
    } else if total_mins < 60 {
        format!("in {total_mins} minutes")
    } else {
        let hours = total_mins / 60;
        let mins = total_mins % 60;
        let hour_unit = if hours == 1 { "hour" } else { "hours" };
        if mins == 0 {
            format!("in {hours} {hour_unit}")
        } else {
            let min_unit = if mins == 1 { "minute" } else { "minutes" };
            format!("in {hours} {hour_unit} {mins} {min_unit}")
        }
    };
    let utc_label = target.format("%b %-d at %H:%M UTC");
    format!("{relative} ({utc_label})")
}

/// Resolves `(platform_account_id, slot)` for a linked YouTube playlist owned by `user_id` so
/// single-playlist sync endpoints can enforce Pro write entitlements on `alt` accounts.
pub async fn get_playlist_account_slot(
    pool: &PgPool,
    user_id: i64,
    linked_playlist_id: Uuid,
) -> Result<Option<(Uuid, String)>, sqlx::Error> {
    sqlx::query_as(
        r#"
        SELECT ysp.platform_account_id, pa.slot
        FROM youtube_synced_playlists ysp
        JOIN platform_accounts pa ON pa.id = ysp.platform_account_id
        WHERE ysp.id = $1 AND ysp.user_id = $2
        "#,
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

/// Returns the user's linked YouTube playlists, sync status, cooldown windows, and total saved
/// YouTube video count strictly for `account`.
pub async fn get_sync_status(
    pool: &PgPool,
    user_id: i64,
    account: &ResolvedPlatformAccount,
    configured: bool,
    auto_sync_interval_days: i64,
    manual_sync_cooldown_hours: i64,
) -> Result<YouTubeSyncStatusResponse, sqlx::Error> {
    let total_saved_items: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM saved_items WHERE user_id = $1 AND platform_account_id = $2",
    )
    .bind(user_id)
    .bind(account.id)
    .fetch_one(pool)
    .await?;

    let rows: Vec<SyncedPlaylistRow> = sqlx::query_as(
        r#"
        SELECT id, platform_account_id, playlist_id, playlist_title, channel_title, privacy_status,
               thumbnail_url, collection_id, status, item_count, last_synced_at, last_manual_sync_at,
               next_scheduled_sync_at, sync_in_progress, last_sync_error, updated_at
        FROM youtube_synced_playlists
        WHERE user_id = $1 AND platform_account_id = $2
        ORDER BY created_at DESC
        "#,
    )
    .bind(user_id)
    .bind(account.id)
    .fetch_all(pool)
    .await?;

    let now = Utc::now();
    let playlists: Vec<YouTubeSyncedPlaylistResponse> = rows
        .into_iter()
        .map(|row| row.into_response(configured, manual_sync_cooldown_hours, now))
        .collect();

    let playlist_count = playlists.len();
    let connected = playlist_count > 0;
    let status = if !connected {
        "disconnected".to_owned()
    } else if playlists.iter().any(|p| p.status == "error") {
        "error".to_owned()
    } else {
        "connected".to_owned()
    };

    let last_synced_at = playlists.iter().filter_map(|p| p.last_synced_at).max();
    let next_scheduled_sync_at = playlists
        .iter()
        .filter_map(|p| p.next_scheduled_sync_at)
        .min();
    let sync_in_progress = playlists.iter().any(|p| p.sync_in_progress);
    let last_sync_error = playlists
        .iter()
        .find(|p| p.status == "error")
        .and_then(|p| p.last_sync_error.clone())
        .or_else(|| {
            playlists
                .iter()
                .find_map(|p| p.last_sync_error.clone())
        });
    let can_manual_sync = configured && playlists.iter().any(|p| p.can_manual_sync);
    let next_manual_sync_at = if can_manual_sync {
        None
    } else {
        playlists
            .iter()
            .filter_map(|p| p.next_manual_sync_at)
            .filter(|ts| *ts > now)
            .min()
    };

    Ok(YouTubeSyncStatusResponse {
        account_id: account.id,
        account_slot: account.slot.clone(),
        account_label: account.label.clone(),
        configured,
        connected,
        status,
        playlist_count,
        playlists,
        last_synced_at,
        next_scheduled_sync_at,
        sync_in_progress,
        last_sync_error,
        can_manual_sync,
        next_manual_sync_at,
        auto_sync_interval_days,
        manual_sync_cooldown_hours,
        total_saved_items,
    })
}

/// Validates and links a public/unlisted YouTube playlist for `(user_id, account_id)`, then runs
/// an immediate sync. If the playlist is already linked under this account, delegates to a manual
/// re-sync with `created = false`.
pub async fn add_and_sync_playlist(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    account_id: Uuid,
    playlist_input: &str,
) -> Result<YouTubePlaylistSyncOutcome, YouTubeSyncError> {
    let playlist_id = YouTubeDataApiClient::parse_playlist_id(playlist_input)?;

    let existing_id: Option<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM youtube_synced_playlists
        WHERE user_id = $1 AND platform_account_id = $2 AND playlist_id = $3
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(&playlist_id)
    .fetch_optional(pool)
    .await?;

    if let Some(linked_id) = existing_id {
        let mut outcome = sync_single_playlist(
            pool,
            client,
            user_id,
            linked_id,
            YouTubeSyncTrigger::Manual,
        )
        .await?;
        outcome.created = false;
        return Ok(outcome);
    }

    // Validate accessibility via YouTube Data API before inserting a database row so invalid or
    // private playlists never leave orphaned entries.
    let metadata = client.fetch_playlist_metadata(&playlist_id).await?;
    let next_scheduled =
        Utc::now() + Duration::days(client.config().auto_sync_interval_days);
    let new_id = Uuid::new_v4();

    let inserted_id: Option<Uuid> = sqlx::query_scalar(
        r#"
        INSERT INTO youtube_synced_playlists (
            id, user_id, platform_account_id, playlist_id, playlist_title, channel_title,
            privacy_status, thumbnail_url, status, item_count, next_scheduled_sync_at,
            sync_in_progress
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', 0, $9, TRUE)
        ON CONFLICT (user_id, platform_account_id, playlist_id) DO NOTHING
        RETURNING id
        "#,
    )
    .bind(new_id)
    .bind(user_id)
    .bind(account_id)
    .bind(&metadata.playlist_id)
    .bind(&metadata.title)
    .bind(metadata.channel_title.as_deref())
    .bind(metadata.privacy_status.as_deref())
    .bind(metadata.thumbnail_url.as_deref())
    .bind(next_scheduled)
    .fetch_optional(pool)
    .await?;

    let Some(linked_id) = inserted_id else {
        // Another concurrent request linked this playlist just ahead of us.
        let concurrent_id: Uuid = sqlx::query_scalar(
            r#"
            SELECT id
            FROM youtube_synced_playlists
            WHERE user_id = $1 AND platform_account_id = $2 AND playlist_id = $3
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&metadata.playlist_id)
        .fetch_one(pool)
        .await?;
        let mut outcome = sync_single_playlist(
            pool,
            client,
            user_id,
            concurrent_id,
            YouTubeSyncTrigger::Manual,
        )
        .await?;
        outcome.created = false;
        return Ok(outcome);
    };

    let canonical_playlist_id = metadata.playlist_id.clone();
    run_claimed_playlist_sync(
        pool,
        client,
        user_id,
        account_id,
        linked_id,
        &canonical_playlist_id,
        None,
        Some(metadata),
        YouTubeSyncTrigger::Initial,
        true,
    )
    .await
}

/// Syncs a single linked YouTube playlist for `user_id`, enforcing stale-lock recovery (30 min)
/// and per-playlist manual cooldown windows.
pub async fn sync_single_playlist(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    linked_playlist_id: Uuid,
    trigger: YouTubeSyncTrigger,
) -> Result<YouTubePlaylistSyncOutcome, YouTubeSyncError> {
    let claimed = claim_playlist_sync_slot(pool, client, user_id, linked_playlist_id, trigger).await?;

    run_claimed_playlist_sync(
        pool,
        client,
        user_id,
        claimed.platform_account_id,
        claimed.id,
        &claimed.playlist_id,
        claimed.collection_id,
        None,
        trigger,
        false,
    )
    .await
}

/// Syncs all eligible linked YouTube playlists for `(user_id, account_id)`.
///
/// Returns [`YouTubeSyncError::NoPlaylistsLinked`] when the account has no linked playlists, or
/// [`YouTubeSyncError::CooldownActive`] when playlists exist but every one is still on manual
/// cooldown. If at least one playlist is eligible and succeeds, completes cleanly while skipping
/// playlists currently on cooldown.
pub async fn sync_all_playlists(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    account_id: Uuid,
    trigger: YouTubeSyncTrigger,
) -> Result<YouTubeSyncAllOutcome, YouTubeSyncError> {
    let linked_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM youtube_synced_playlists
        WHERE user_id = $1 AND platform_account_id = $2
        ORDER BY created_at ASC
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_all(pool)
    .await?;

    if linked_ids.is_empty() {
        return Err(YouTubeSyncError::NoPlaylistsLinked);
    }

    let mut synced_playlists = 0usize;
    let mut fetched_items = 0usize;
    let mut new_items = 0usize;
    let mut earliest_cooldown: Option<DateTime<Utc>> = None;
    let mut saw_in_progress = false;
    let mut first_error: Option<YouTubeSyncError> = None;

    for linked_id in linked_ids {
        match sync_single_playlist(pool, client, user_id, linked_id, trigger).await {
            Ok(outcome) => {
                synced_playlists += 1;
                fetched_items += outcome.fetched_items;
                new_items += outcome.new_items;
            }
            Err(YouTubeSyncError::CooldownActive {
                next_manual_sync_at,
            }) => {
                earliest_cooldown = Some(match earliest_cooldown {
                    Some(existing) => existing.min(next_manual_sync_at),
                    None => next_manual_sync_at,
                });
            }
            Err(YouTubeSyncError::AlreadyInProgress) => {
                saw_in_progress = true;
            }
            Err(YouTubeSyncError::NotFound) => {}
            Err(error) => {
                let stop_early = matches!(
                    error,
                    YouTubeSyncError::Api(
                        YouTubeApiError::QuotaExceeded(_) | YouTubeApiError::Unauthorized(_)
                    )
                );
                tracing::warn!(
                    user_id,
                    %linked_id,
                    trigger = trigger.as_str(),
                    error = %error,
                    "YouTube playlist failed during sync-all run"
                );
                if first_error.is_none() {
                    first_error = Some(error);
                }
                if stop_early {
                    break;
                }
            }
        }
    }

    if synced_playlists > 0 {
        return Ok(YouTubeSyncAllOutcome {
            synced_playlists,
            fetched_items,
            new_items,
            status: "completed",
        });
    }

    if let Some(error) = first_error {
        return Err(error);
    }
    if let Some(next_manual_sync_at) = earliest_cooldown {
        return Err(YouTubeSyncError::CooldownActive {
            next_manual_sync_at,
        });
    }
    if saw_in_progress {
        return Err(YouTubeSyncError::AlreadyInProgress);
    }

    Err(YouTubeSyncError::NoPlaylistsLinked)
}

/// Compatibility aliases matching route handler naming.
pub use self::sync_all_playlists as sync_all_user_playlists;
pub use self::sync_single_playlist as sync_user_playlist;

/// Unlinks a synced YouTube playlist while preserving already-imported videos and its collection
/// locally in Saves Central.
pub async fn remove_synced_playlist(
    pool: &PgPool,
    user_id: i64,
    linked_playlist_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "DELETE FROM youtube_synced_playlists WHERE id = $1 AND user_id = $2",
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .execute(pool)
    .await?;

    Ok(result.rows_affected() > 0)
}

/// Spawns a background Tokio task that periodically polls for due YouTube playlists and runs
/// scheduled syncs sequentially.
pub fn spawn_youtube_sync_worker(
    pool: PgPool,
    client: YouTubeDataApiClient,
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
            "Started periodic YouTube playlist sync worker"
        );

        loop {
            interval.tick().await;
            if let Err(error) = run_due_scheduled_syncs(&pool, &client, &billing).await {
                tracing::error!(error = %error, "Periodic YouTube sync scan failed");
            }
        }
    });
}

async fn run_due_scheduled_syncs(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    billing: &BillingService,
) -> Result<(), sqlx::Error> {
    // Release abandoned locks from crashed worker runs so the partial index query picks them up.
    let stale_cutoff = Utc::now() - Duration::minutes(STALE_SYNC_LOCK_MINUTES);
    sqlx::query(
        r#"
        UPDATE youtube_synced_playlists
        SET sync_in_progress = FALSE,
            updated_at = NOW()
        WHERE sync_in_progress = TRUE
          AND updated_at <= $1
        "#,
    )
    .bind(stale_cutoff)
    .execute(pool)
    .await?;

    let due_playlists: Vec<(Uuid, i64, String)> = sqlx::query_as(
        r#"
        SELECT ysp.id, ysp.user_id, pa.slot
        FROM youtube_synced_playlists ysp
        JOIN platform_accounts pa ON pa.id = ysp.platform_account_id
        WHERE ysp.status IN ('active', 'error')
          AND ysp.sync_in_progress = FALSE
          AND ysp.next_scheduled_sync_at IS NOT NULL
          AND ysp.next_scheduled_sync_at <= NOW()
        ORDER BY ysp.next_scheduled_sync_at ASC
        LIMIT $1
        "#,
    )
    .bind(WORKER_BATCH_LIMIT)
    .fetch_all(pool)
    .await?;

    for (linked_id, user_id, slot) in due_playlists {
        if slot == SLOT_ALT && !billing.is_user_pro(pool, user_id).await.unwrap_or(false) {
            // Defer expired-Pro Alt playlist syncs by 24h without marking them errored so they
            // neither consume YouTube quota nor starve the LIMIT worker queue.
            let deferred_until = Utc::now() + Duration::hours(24);
            let _ = sqlx::query(
                r#"
                UPDATE youtube_synced_playlists
                SET next_scheduled_sync_at = $3,
                    updated_at = NOW()
                WHERE id = $1 AND user_id = $2
                "#,
            )
            .bind(linked_id)
            .bind(user_id)
            .bind(deferred_until)
            .execute(pool)
            .await;
            tracing::debug!(
                user_id,
                %linked_id,
                "Deferred scheduled YouTube Alt playlist sync because Pro entitlement is inactive"
            );
            continue;
        }

        match sync_single_playlist(
            pool,
            client,
            user_id,
            linked_id,
            YouTubeSyncTrigger::Scheduled,
        )
        .await
        {
            Ok(_) => {}
            Err(YouTubeSyncError::AlreadyInProgress | YouTubeSyncError::NotFound) => {}
            Err(YouTubeSyncError::Api(YouTubeApiError::QuotaExceeded(msg))) => {
                tracing::warn!(
                    user_id,
                    %linked_id,
                    error = %msg,
                    "Stopping scheduled YouTube sync tick after quota exhaustion"
                );
                break;
            }
            Err(error) => {
                tracing::warn!(
                    user_id,
                    %linked_id,
                    error = %error,
                    "Scheduled YouTube playlist sync failed"
                );
            }
        }
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_claimed_playlist_sync(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    account_id: Uuid,
    linked_playlist_id: Uuid,
    playlist_id: &str,
    existing_collection_id: Option<Uuid>,
    prefetched_metadata: Option<YouTubePlaylistMetadata>,
    trigger: YouTubeSyncTrigger,
    created: bool,
) -> Result<YouTubePlaylistSyncOutcome, YouTubeSyncError> {
    let batch_id = create_youtube_batch(pool, user_id, account_id, trigger).await?;

    let work_result = execute_playlist_sync(
        pool,
        client,
        user_id,
        account_id,
        batch_id,
        playlist_id,
        existing_collection_id,
        prefetched_metadata,
    )
    .await;

    match work_result {
        Ok(persisted) => {
            let updated_row = finalize_successful_sync(
                pool,
                client,
                user_id,
                linked_playlist_id,
                batch_id,
                trigger,
                &persisted.metadata,
                persisted.collection_id,
                persisted.fetched_items,
            )
            .await?;

            let playlist_response = updated_row.into_response(
                true,
                client.config().manual_sync_cooldown_hours,
                Utc::now(),
            );

            tracing::info!(
                user_id,
                %linked_playlist_id,
                %batch_id,
                playlist_id = %persisted.metadata.playlist_id,
                trigger = trigger.as_str(),
                fetched_items = persisted.fetched_items,
                new_items = persisted.new_items,
                "Completed YouTube playlist sync"
            );

            Ok(YouTubePlaylistSyncOutcome {
                batch_id,
                playlist: playlist_response,
                fetched_items: persisted.fetched_items,
                new_items: persisted.new_items,
                status: "completed",
                created,
            })
        }
        Err(error) => {
            let message = error.to_string();
            tracing::warn!(
                user_id,
                %linked_playlist_id,
                %batch_id,
                playlist_id,
                trigger = trigger.as_str(),
                error = %message,
                "YouTube playlist sync failed"
            );
            let _ =
                finalize_failed_sync(pool, user_id, linked_playlist_id, batch_id, &message).await;
            Err(error)
        }
    }
}

async fn claim_playlist_sync_slot(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    linked_playlist_id: Uuid,
    trigger: YouTubeSyncTrigger,
) -> Result<SyncedPlaylistRow, YouTubeSyncError> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query_as::<_, SyncedPlaylistRow>(
        r#"
        SELECT id, platform_account_id, playlist_id, playlist_title, channel_title, privacy_status,
               thumbnail_url, collection_id, status, item_count, last_synced_at, last_manual_sync_at,
               next_scheduled_sync_at, sync_in_progress, last_sync_error, updated_at
        FROM youtube_synced_playlists
        WHERE id = $1 AND user_id = $2
        FOR UPDATE
        "#,
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(YouTubeSyncError::NotFound)?;

    let now = Utc::now();
    if row.sync_in_progress && row.updated_at > now - Duration::minutes(STALE_SYNC_LOCK_MINUTES) {
        return Err(YouTubeSyncError::AlreadyInProgress);
    }

    if trigger == YouTubeSyncTrigger::Manual
        && let Some(last_manual) = row.last_manual_sync_at
    {
        let next_allowed =
            last_manual + Duration::hours(client.config().manual_sync_cooldown_hours);
        if now < next_allowed {
            return Err(YouTubeSyncError::CooldownActive {
                next_manual_sync_at: next_allowed,
            });
        }
    }

    sqlx::query(
        r#"
        UPDATE youtube_synced_playlists
        SET sync_in_progress = TRUE,
            updated_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(row)
}

async fn create_youtube_batch(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    trigger: YouTubeSyncTrigger,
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
    .bind(PLATFORM_YOUTUBE)
    .bind(account_id)
    .bind(trigger.as_str())
    .execute(pool)
    .await?;
    Ok(id)
}

struct PersistedPlaylistSync {
    metadata: YouTubePlaylistMetadata,
    collection_id: Uuid,
    fetched_items: usize,
    new_items: usize,
}

#[allow(clippy::too_many_arguments)]
async fn execute_playlist_sync(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    playlist_id: &str,
    existing_collection_id: Option<Uuid>,
    prefetched_metadata: Option<YouTubePlaylistMetadata>,
) -> Result<PersistedPlaylistSync, YouTubeSyncError> {
    let metadata = match prefetched_metadata {
        Some(meta) => meta,
        None => client.fetch_playlist_metadata(playlist_id).await?,
    };
    let items = client
        .fetch_playlist_items(&metadata.playlist_id, DEFAULT_MAX_PLAYLIST_PAGES)
        .await?;

    let (collection_id, new_items) = persist_scoped_playlist(
        pool,
        user_id,
        account_id,
        batch_id,
        existing_collection_id,
        &metadata,
        &items,
    )
    .await?;

    Ok(PersistedPlaylistSync {
        metadata,
        collection_id,
        fetched_items: items.len(),
        new_items,
    })
}

/// Persists a single synced YouTube playlist inside a transaction scoped strictly to that
/// account and playlist's `collections` row.
///
/// Guarantees:
/// - Existing `saved_items` are enriched via `COALESCE` / JSONB merge without wiping Takeout data.
/// - `saved_item_collections` reconciliation touches ONLY `collection_id = resolved_collection_id`
///   and `source = 'import'`, leaving all other playlists and manual collections untouched.
async fn persist_scoped_playlist(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    existing_collection_id: Option<Uuid>,
    metadata: &YouTubePlaylistMetadata,
    items: &[YouTubeApiPlaylistItem],
) -> Result<(Uuid, usize), sqlx::Error> {
    let mut tx = pool.begin().await?;
    let lock_key = account_collections_lock_key(PLATFORM_YOUTUBE, user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    let incoming_keys: Vec<String> = items.iter().map(|item| item.video_id.clone()).collect();
    let existing_keys: HashSet<String> = if incoming_keys.is_empty() {
        HashSet::new()
    } else {
        sqlx::query_scalar(
            r#"
            SELECT identity_key
            FROM saved_items
            WHERE user_id = $1
              AND platform_account_id = $2
              AND identity_key = ANY($3::text[])
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&incoming_keys)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect()
    };
    let new_items = items
        .iter()
        .filter(|item| !existing_keys.contains(&item.video_id))
        .count();

    let mut item_ids_by_key: HashMap<String, Uuid> = HashMap::with_capacity(items.len());
    for chunk in items.chunks(ITEM_UPSERT_CHUNK_SIZE) {
        let upserted =
            upsert_youtube_items_chunk(&mut tx, user_id, account_id, &metadata.playlist_id, chunk)
                .await?;
        for (identity_key, item_id) in upserted {
            item_ids_by_key.insert(identity_key, item_id);
        }
    }

    let collection_id = resolve_or_create_playlist_collection(
        &mut tx,
        user_id,
        account_id,
        existing_collection_id,
        metadata,
    )
    .await?;

    let current_item_ids: Vec<Uuid> = items
        .iter()
        .filter_map(|item| item_ids_by_key.get(&item.video_id).copied())
        .collect();

    // Scoped reconciliation: remove only import-sourced memberships that left THIS playlist.
    if current_item_ids.is_empty() {
        sqlx::query(
            r#"
            DELETE FROM saved_item_collections
            WHERE collection_id = $1
              AND source = 'import'
            "#,
        )
        .bind(collection_id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            r#"
            DELETE FROM saved_item_collections
            WHERE collection_id = $1
              AND source = 'import'
              AND NOT (saved_item_id = ANY($2::uuid[]))
            "#,
        )
        .bind(collection_id)
        .bind(&current_item_ids)
        .execute(&mut *tx)
        .await?;

        for chunk in current_item_ids.chunks(MEMBERSHIP_UPSERT_CHUNK_SIZE) {
            sqlx::query(
                r#"
                INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
                SELECT item_id, $1, 'import'
                FROM UNNEST($2::uuid[]) AS item_id
                ON CONFLICT (saved_item_id, collection_id) DO UPDATE
                SET source = 'import'
                "#,
            )
            .bind(collection_id)
            .bind(chunk)
            .execute(&mut *tx)
            .await?;
        }
    }

    let total_items = i32::try_from(items.len()).unwrap_or(i32::MAX);
    sqlx::query(
        r#"
        UPDATE import_batches
        SET status = 'completed',
            total_items = $3,
            total_collections = 1,
            imported_items = $3,
            imported_collections = 1,
            completed_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(batch_id)
    .bind(user_id)
    .bind(total_items)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((collection_id, new_items))
}

async fn upsert_youtube_items_chunk(
    tx: &mut Transaction<'_, Postgres>,
    user_id: i64,
    account_id: Uuid,
    playlist_id: &str,
    chunk: &[YouTubeApiPlaylistItem],
) -> Result<Vec<(String, Uuid)>, sqlx::Error> {
    let len = chunk.len();
    let mut ids = Vec::with_capacity(len);
    let mut identity_keys = Vec::with_capacity(len);
    let mut external_ids: Vec<Option<String>> = Vec::with_capacity(len);
    let mut urls = Vec::with_capacity(len);
    let mut canonical_urls = Vec::with_capacity(len);
    let mut captions: Vec<Option<String>> = Vec::with_capacity(len);
    let mut titles: Vec<Option<String>> = Vec::with_capacity(len);
    let mut hashtags_json: Vec<Value> = Vec::with_capacity(len);
    let mut owner_names: Vec<Option<String>> = Vec::with_capacity(len);
    let mut owner_urls: Vec<Option<String>> = Vec::with_capacity(len);
    let mut saved_ats: Vec<Option<DateTime<Utc>>> = Vec::with_capacity(len);
    let mut raw_datas: Vec<Value> = Vec::with_capacity(len);

    for item in chunk {
        let watch_url = youtube_watch_url(&item.video_id);
        let raw_data = json!({
            "video_id": item.video_id,
            "embed_url": youtube_embed_url(&item.video_id),
            "media": [{
                "media_key": item.video_id,
                "type": "video",
                "url": null,
                "preview_image_url": item.thumbnail_url,
                "alt_text": item.title,
            }],
            "sync_source": "youtube_data_api",
            "playlist_id": playlist_id,
            "video_published_at": item.video_published_at,
        });

        ids.push(Uuid::new_v4());
        identity_keys.push(item.video_id.clone());
        external_ids.push(Some(item.video_id.clone()));
        urls.push(watch_url.clone());
        canonical_urls.push(watch_url);
        captions.push(item.caption.clone());
        titles.push(item.title.clone());
        hashtags_json.push(Value::Array(
            item.hashtags.iter().cloned().map(Value::String).collect(),
        ));
        owner_names.push(item.owner_name.clone());
        owner_urls.push(item.owner_url.clone());
        saved_ats.push(item.saved_at);
        raw_datas.push(raw_data);
    }

    sqlx::query_as(
        r#"
        INSERT INTO saved_items (
            id, user_id, platform, platform_account_id, identity_key, external_id, url, canonical_url,
            caption, title, hashtags, owner_name, owner_url, saved_at, raw_data
        )
        SELECT
            u.id,
            $1,
            'youtube',
            $2,
            u.identity_key,
            u.external_id,
            u.url,
            u.canonical_url,
            u.caption,
            u.title,
            COALESCE(ARRAY(SELECT jsonb_array_elements_text(u.hashtags_json)), '{}'::text[]),
            u.owner_name,
            u.owner_url,
            u.saved_at,
            u.raw_data
        FROM UNNEST(
            $3::uuid[],
            $4::text[],
            $5::text[],
            $6::text[],
            $7::text[],
            $8::text[],
            $9::text[],
            $10::jsonb[],
            $11::text[],
            $12::text[],
            $13::timestamptz[],
            $14::jsonb[]
        ) AS u(
            id, identity_key, external_id, url, canonical_url,
            caption, title, hashtags_json, owner_name, owner_url,
            saved_at, raw_data
        )
        ON CONFLICT (user_id, platform_account_id, identity_key) DO UPDATE SET
            external_id = COALESCE(EXCLUDED.external_id, saved_items.external_id),
            url = EXCLUDED.url,
            canonical_url = EXCLUDED.canonical_url,
            caption = COALESCE(EXCLUDED.caption, saved_items.caption),
            title = COALESCE(EXCLUDED.title, saved_items.title),
            hashtags = CASE
                WHEN cardinality(EXCLUDED.hashtags) > 0 THEN EXCLUDED.hashtags
                ELSE saved_items.hashtags
            END,
            owner_name = COALESCE(EXCLUDED.owner_name, saved_items.owner_name),
            owner_url = COALESCE(EXCLUDED.owner_url, saved_items.owner_url),
            saved_at = COALESCE(EXCLUDED.saved_at, saved_items.saved_at),
            raw_data = COALESCE(saved_items.raw_data, '{}'::jsonb) || EXCLUDED.raw_data,
            updated_at = NOW()
        RETURNING identity_key, id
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
    .bind(&titles)
    .bind(&hashtags_json)
    .bind(&owner_names)
    .bind(&owner_urls)
    .bind(&saved_ats)
    .bind(&raw_datas)
    .fetch_all(&mut **tx)
    .await
}

/// Finds or creates the `collections` row backing a synced YouTube playlist without colliding with
/// user-created manual collections or other linked playlists inside the same platform account.
async fn resolve_or_create_playlist_collection(
    tx: &mut Transaction<'_, Postgres>,
    user_id: i64,
    account_id: Uuid,
    existing_collection_id: Option<Uuid>,
    metadata: &YouTubePlaylistMetadata,
) -> Result<Uuid, sqlx::Error> {
    let desired_title = {
        let trimmed = metadata.title.trim();
        if trimmed.is_empty() {
            metadata.playlist_id.clone()
        } else {
            trimmed.to_owned()
        }
    };

    let collection_raw = json!({
        "playlist_id": metadata.playlist_id,
        "title": desired_title,
        "description": metadata.description,
        "channel_title": metadata.channel_title,
        "channel_id": metadata.channel_id,
        "privacy_status": metadata.privacy_status,
        "thumbnail_url": metadata.thumbnail_url,
        "sync_source": "youtube_data_api",
    });

    // Load all YouTube collections for this account under the advisory lock so name resolution is
    // deterministic and never violates UNIQUE (user_id, platform_account_id, name).
    let existing_collections: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT id, name, source
        FROM collections
        WHERE user_id = $1 AND platform_account_id = $2
        ORDER BY created_at ASC
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_all(&mut **tx)
    .await?;

    let claimed_by_other_playlists: HashSet<Uuid> = sqlx::query_scalar(
        r#"
        SELECT collection_id
        FROM youtube_synced_playlists
        WHERE user_id = $1
          AND platform_account_id = $2
          AND playlist_id <> $3
          AND collection_id IS NOT NULL
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .bind(&metadata.playlist_id)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect();

    // 1. Prefer the previously linked collection_id if it still exists.
    let target_existing_id = existing_collection_id
        .filter(|cid| existing_collections.iter().any(|(id, _, _)| id == cid))
        .or_else(|| {
            // 2. Fall back to an unclaimed import-sourced collection matching the playlist title
            //    case-insensitively (e.g., adopting a previously Takeout-imported playlist).
            let lower_desired = desired_title.to_lowercase();
            existing_collections
                .iter()
                .find(|(id, name, source)| {
                    source == "import"
                        && !claimed_by_other_playlists.contains(id)
                        && name.to_lowercase() == lower_desired
                })
                .map(|(id, _, _)| *id)
        });

    let taken_names: HashSet<String> = existing_collections
        .iter()
        .filter(|(id, _, _)| target_existing_id != Some(*id))
        .map(|(_, name, _)| name.to_lowercase())
        .collect();

    let resolved_name = choose_non_conflicting_name(&desired_title, &taken_names);

    if let Some(collection_id) = target_existing_id {
        sqlx::query(
            r#"
            UPDATE collections
            SET name = $4,
                source_name = $5,
                type = COALESCE(type, 'playlist'),
                privacy = COALESCE($6, privacy),
                updated_at_source = NOW(),
                raw_data = COALESCE(raw_data, '{}'::jsonb) || $7,
                updated_at = NOW()
            WHERE id = $1 AND user_id = $2 AND platform_account_id = $3
            "#,
        )
        .bind(collection_id)
        .bind(user_id)
        .bind(account_id)
        .bind(&resolved_name)
        .bind(&desired_title)
        .bind(metadata.privacy_status.as_deref())
        .bind(&collection_raw)
        .execute(&mut **tx)
        .await?;

        return Ok(collection_id);
    }

    let collection_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO collections (
            id, user_id, platform, platform_account_id, name, source, source_name, type, privacy,
            updated_at_source, raw_data
        )
        VALUES ($1, $2, $3, $4, $5, 'import', $6, 'playlist', $7, NOW(), $8)
        "#,
    )
    .bind(collection_id)
    .bind(user_id)
    .bind(PLATFORM_YOUTUBE)
    .bind(account_id)
    .bind(&resolved_name)
    .bind(&desired_title)
    .bind(metadata.privacy_status.as_deref())
    .bind(&collection_raw)
    .execute(&mut **tx)
    .await?;

    Ok(collection_id)
}

fn choose_non_conflicting_name(desired: &str, taken_lower: &HashSet<String>) -> String {
    if !taken_lower.contains(&desired.to_lowercase()) {
        return desired.to_owned();
    }

    let youtube_suffixed = format!("{desired} (YouTube)");
    if !taken_lower.contains(&youtube_suffixed.to_lowercase()) {
        return youtube_suffixed;
    }

    for counter in 2..=1000 {
        let candidate = format!("{desired} (YouTube {counter})");
        if !taken_lower.contains(&candidate.to_lowercase()) {
            return candidate;
        }
    }

    format!("{desired} ({})", &Uuid::new_v4().simple().to_string()[..8])
}

#[allow(clippy::too_many_arguments)]
async fn finalize_successful_sync(
    pool: &PgPool,
    client: &YouTubeDataApiClient,
    user_id: i64,
    linked_playlist_id: Uuid,
    batch_id: Uuid,
    trigger: YouTubeSyncTrigger,
    metadata: &YouTubePlaylistMetadata,
    collection_id: Uuid,
    fetched_items: usize,
) -> Result<SyncedPlaylistRow, sqlx::Error> {
    let now = Utc::now();
    let next_scheduled = now + Duration::days(client.config().auto_sync_interval_days);
    let update_manual_clock = matches!(
        trigger,
        YouTubeSyncTrigger::Initial | YouTubeSyncTrigger::Manual
    );
    let item_count = i32::try_from(fetched_items).unwrap_or(i32::MAX);

    sqlx::query_as::<_, SyncedPlaylistRow>(
        r#"
        UPDATE youtube_synced_playlists
        SET playlist_title = $3,
            channel_title = $4,
            privacy_status = $5,
            thumbnail_url = $6,
            collection_id = $7,
            status = 'active',
            item_count = $8,
            last_synced_at = $9,
            last_manual_sync_at = CASE WHEN $10 THEN $9 ELSE last_manual_sync_at END,
            next_scheduled_sync_at = $11,
            sync_in_progress = FALSE,
            last_sync_error = NULL,
            last_batch_id = $12,
            updated_at = NOW()
        WHERE id = $1 AND user_id = $2
        RETURNING id, platform_account_id, playlist_id, playlist_title, channel_title,
                  privacy_status, thumbnail_url, collection_id, status, item_count,
                  last_synced_at, last_manual_sync_at, next_scheduled_sync_at,
                  sync_in_progress, last_sync_error, updated_at
        "#,
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .bind(&metadata.title)
    .bind(metadata.channel_title.as_deref())
    .bind(metadata.privacy_status.as_deref())
    .bind(metadata.thumbnail_url.as_deref())
    .bind(collection_id)
    .bind(item_count)
    .bind(now)
    .bind(update_manual_clock)
    .bind(next_scheduled)
    .bind(batch_id)
    .fetch_one(pool)
    .await
}

async fn finalize_failed_sync(
    pool: &PgPool,
    user_id: i64,
    linked_playlist_id: Uuid,
    batch_id: Uuid,
    message: &str,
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

    let retry_at = Utc::now() + Duration::hours(SCHEDULED_ERROR_RETRY_HOURS);

    // Intentionally leave `last_manual_sync_at` untouched so failed runs do not burn cooldown.
    sqlx::query(
        r#"
        UPDATE youtube_synced_playlists
        SET status = 'error',
            sync_in_progress = FALSE,
            next_scheduled_sync_at = $3,
            last_sync_error = $4,
            last_batch_id = $5,
            updated_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(linked_playlist_id)
    .bind(user_id)
    .bind(retry_at)
    .bind(message)
    .bind(batch_id)
    .execute(pool)
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_non_conflicting_collection_names_gracefully() {
        let mut taken = HashSet::new();
        assert_eq!(choose_non_conflicting_name("Favorites", &taken), "Favorites");

        taken.insert("favorites".to_owned());
        assert_eq!(
            choose_non_conflicting_name("Favorites", &taken),
            "Favorites (YouTube)"
        );

        taken.insert("favorites (youtube)".to_owned());
        assert_eq!(
            choose_non_conflicting_name("Favorites", &taken),
            "Favorites (YouTube 2)"
        );
    }

    #[test]
    fn maps_youtube_sync_errors_to_expected_http_statuses() {
        assert_eq!(
            ApiError::from(YouTubeSyncError::NotFound).status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::NoPlaylistsLinked).status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::AlreadyInProgress).status,
            StatusCode::CONFLICT
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::CooldownActive {
                next_manual_sync_at: Utc::now()
            })
            .status,
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::Api(
                YouTubeApiError::InvalidPlaylistInput("bad".to_owned())
            ))
            .status,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::Api(
                YouTubeApiError::PrivateSystemPlaylist("wl".to_owned())
            ))
            .status,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::Api(
                YouTubeApiError::PlaylistNotAccessible("private".to_owned())
            ))
            .status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::Api(YouTubeApiError::QuotaExceeded(
                "quota".to_owned()
            )))
            .status,
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            ApiError::from(YouTubeSyncError::Api(YouTubeApiError::Unauthorized(
                "bad key".to_owned()
            )))
            .status,
            StatusCode::BAD_GATEWAY
        );
    }

    #[test]
    fn formats_cooldown_retry_window_without_raw_rfc3339_microseconds() {
        let now = DateTime::parse_from_rfc3339("2026-12-28T19:20:49Z")
            .unwrap()
            .with_timezone(&Utc);
        let target = DateTime::parse_from_rfc3339("2026-12-28T20:17:00.509850Z")
            .unwrap()
            .with_timezone(&Utc);
        let formatted = format_cooldown_retry_window(target, now);
        assert_eq!(formatted, "in 57 minutes (Dec 28 at 20:17 UTC)");

        let soon = now + Duration::seconds(20);
        assert_eq!(
            format_cooldown_retry_window(soon, now),
            "in less than a minute (Dec 28 at 19:21 UTC)"
        );
    }
}
