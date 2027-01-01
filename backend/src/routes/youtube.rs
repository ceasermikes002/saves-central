//! YouTube Data API v3 playlist subscription, status, manual sync, and removal handlers.

use crate::{
    config::{
        DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS, DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS,
    },
    error::ApiError,
    platforms::youtube::{
        client::YouTubeDataApiClient,
        sync::{
            self as youtube_sync, YouTubePlaylistSyncOutcome, YouTubeSyncAllOutcome,
            YouTubeSyncError, YouTubeSyncStatusResponse, YouTubeSyncTrigger,
        },
    },
    repositories::platform_accounts::resolve_platform_account,
    routes::{AppState, PlatformQuery, no_store_headers},
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use rs_auth::axum::extract::CurrentUser;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use uuid::Uuid;

const YOUTUBE_UNCONFIGURED_MESSAGE: &str =
    "YouTube playlist auto-sync is not configured on this server (missing YOUTUBE_API_KEY).";

/// Request body accepted by `POST /api/v1/integrations/youtube/playlists`.
#[derive(Deserialize)]
pub(crate) struct AddYouTubePlaylistRequest {
    playlist_url: String,
    account_id: Option<Uuid>,
}

fn require_youtube_client(state: &AppState) -> Result<&YouTubeDataApiClient, ApiError> {
    state
        .youtube_client
        .as_ref()
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, YOUTUBE_UNCONFIGURED_MESSAGE))
}

/// Returns YouTube playlist auto-sync configuration state, cadence windows, and tracked playlists
/// for the requested YouTube platform account (defaults to `main`).
pub(crate) async fn get_youtube_status(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<YouTubeSyncStatusResponse>), ApiError> {
    let account =
        resolve_platform_account(&state.pool, user.id, "youtube", query.account_id).await?;
    let (configured, auto_days, manual_hours) = match state.youtube_client.as_ref() {
        Some(client) => (
            true,
            client.config().auto_sync_interval_days,
            client.config().manual_sync_cooldown_hours,
        ),
        None => (
            false,
            DEFAULT_YOUTUBE_AUTO_SYNC_INTERVAL_DAYS,
            DEFAULT_YOUTUBE_MANUAL_SYNC_COOLDOWN_HOURS,
        ),
    };

    let status = youtube_sync::get_sync_status(
        &state.pool,
        user.id,
        &account,
        configured,
        auto_days,
        manual_hours,
    )
    .await
    .map_err(|error| {
        tracing::error!(
            user_id = user.id,
            account_id = %account.id,
            error = %error,
            "Failed to read YouTube playlist sync status"
        );
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not retrieve YouTube playlist sync status",
        )
    })?;

    Ok((no_store_headers(), Json(status)))
}

/// Adds (or re-links) a public/unlisted YouTube playlist by URL or ID under the requested YouTube
/// platform account (defaults to `main`) and runs an initial sync.
pub(crate) async fn add_youtube_playlist(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
    Json(payload): Json<AddYouTubePlaylistRequest>,
) -> Result<(StatusCode, HeaderMap, Json<YouTubePlaylistSyncOutcome>), ApiError> {
    let client = require_youtube_client(&state)?;
    let requested_account_id = payload.account_id.or(query.account_id);
    let account =
        resolve_platform_account(&state.pool, user.id, "youtube", requested_account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;

    let outcome = youtube_sync::add_and_sync_playlist(
        &state.pool,
        client,
        user.id,
        account.id,
        &payload.playlist_url,
    )
    .await?;

    let status = if outcome.created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, no_store_headers(), Json(outcome)))
}

/// Triggers a manual sync across all tracked YouTube playlists for the requested YouTube platform
/// account (defaults to `main`).
pub(crate) async fn sync_all_youtube_playlists(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<PlatformQuery>,
) -> Result<(HeaderMap, Json<YouTubeSyncAllOutcome>), ApiError> {
    let client = require_youtube_client(&state)?;
    let account =
        resolve_platform_account(&state.pool, user.id, "youtube", query.account_id).await?;
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &account.slot)
        .await?;

    let outcome = youtube_sync::sync_all_user_playlists(
        &state.pool,
        client,
        user.id,
        account.id,
        YouTubeSyncTrigger::Manual,
    )
    .await?;

    Ok((no_store_headers(), Json(outcome)))
}

/// Triggers a manual sync for a single tracked YouTube playlist owned by the current user,
/// enforcing Pro write entitlements when the playlist belongs to an `alt` account.
pub(crate) async fn sync_youtube_playlist(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<(HeaderMap, Json<YouTubePlaylistSyncOutcome>), ApiError> {
    let client = require_youtube_client(&state)?;
    let Some((_account_id, slot)) =
        youtube_sync::get_playlist_account_slot(&state.pool, user.id, id)
            .await
            .map_err(YouTubeSyncError::Database)?
    else {
        return Err(YouTubeSyncError::NotFound.into());
    };
    state
        .billing
        .require_account_write_entitlement(&state.pool, user.id, &slot)
        .await?;

    let outcome = youtube_sync::sync_user_playlist(
        &state.pool,
        client,
        user.id,
        id,
        YouTubeSyncTrigger::Manual,
    )
    .await?;

    Ok((no_store_headers(), Json(outcome)))
}

/// Stops tracking a YouTube playlist for automatic sync while retaining already-imported videos.
pub(crate) async fn remove_youtube_playlist(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let removed = youtube_sync::remove_synced_playlist(&state.pool, user.id, id)
        .await
        .map_err(|error| {
            tracing::error!(
                user_id = user.id,
                playlist_id = %id,
                error = %error,
                "Failed to remove synced YouTube playlist"
            );
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not remove synced YouTube playlist",
            )
        })?;

    if !removed {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "Synced YouTube playlist not found",
        ));
    }

    Ok((no_store_headers(), Json(json!({ "removed": true }))))
}
