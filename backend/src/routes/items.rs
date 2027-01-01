//! Library-wide saved-item listing, cross-platform keyword search, and context-aware AI search.

use crate::{
    ai_search::{
        MAX_AI_SEARCH_CANDIDATES, MAX_AI_SEARCH_QUERY_CHARS, extract_query_keywords,
    },
    error::ApiError,
    repositories::{
        platform_accounts::{parse_account_slot, resolve_account_by_id},
        saved_items::{
            self as saved_items_repo, CreateManualSavedItemParams, CreateManualSavedItemResult,
            LibraryItemResponse, LibraryItemsResponse, ListSavedItemsParams, PlatformItemCounts,
            parse_optional_platform, resolve_account_scope,
        },
    },
    routes::{AppState, no_store_headers},
};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
};
use rs_auth::axum::extract::CurrentUser;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Arc};
use uuid::Uuid;

/// Query parameters for browsing and searching across saved items within an account scope.
#[derive(Deserialize, Default)]
pub(crate) struct ListItemsQuery {
    pub(crate) platform: Option<String>,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) account_slot: Option<String>,
    pub(crate) collection_id: Option<String>,
    pub(crate) q: Option<String>,
    pub(crate) page: Option<i64>,
    pub(crate) per_page: Option<i64>,
    pub(crate) cursor: Option<String>,
}

/// Request payload for `POST /api/v1/items` (manual share/quick-save).
#[derive(Deserialize)]
pub(crate) struct CreateItemRequest {
    pub(crate) url: String,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) account_slot: Option<String>,
    pub(crate) collection_id: Option<String>,
    pub(crate) caption: Option<String>,
    pub(crate) title: Option<String>,
}

/// Request payload for `POST /api/v1/items/ai-search`.
#[derive(Deserialize)]
pub(crate) struct AiSearchRequest {
    pub(crate) query: String,
    pub(crate) platform: Option<String>,
    #[serde(default)]
    pub(crate) account_id: Option<Uuid>,
    #[serde(default)]
    pub(crate) account_slot: Option<String>,
}

/// Single AI-matched saved item paired with Gemini's concise explanation.
#[derive(Serialize)]
pub(crate) struct AiSearchMatchResponse {
    pub(crate) item: LibraryItemResponse,
    pub(crate) reason: String,
}

/// Response payload for `POST /api/v1/items/ai-search`.
#[derive(Serialize)]
pub(crate) struct AiSearchResponse {
    pub(crate) query: String,
    pub(crate) answer: String,
    pub(crate) matches: Vec<AiSearchMatchResponse>,
    pub(crate) counts: PlatformItemCounts,
    pub(crate) searched_count: usize,
    pub(crate) total_count: i64,
    pub(crate) model: String,
    pub(crate) input_tokens: u64,
    pub(crate) cached_tokens: u64,
    pub(crate) ai_search_used: i32,
    pub(crate) ai_search_limit: i32,
    pub(crate) ai_search_remaining: i32,
}

/// Lists and searches saved items across all platforms for the signed-in user.
pub(crate) async fn list_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<ListItemsQuery>,
) -> Result<(HeaderMap, Json<LibraryItemsResponse>), ApiError> {
    let mut response = saved_items_repo::list_saved_items(
        &state.pool,
        user.id,
        ListSavedItemsParams {
            platform: query.platform,
            account_id: query.account_id,
            account_slot: query.account_slot,
            collection_id: query.collection_id,
            query: query.q,
            page: query.page,
            per_page: query.per_page,
            cursor: query.cursor,
        },
    )
    .await?;
    response.ai_search_enabled = state.ai_search_client.is_some();
    Ok((no_store_headers(), Json(response)))
}

/// Manually saves a supported social post URL into the signed-in user's library.
///
/// Auto-detects the platform from the URL, canonicalizes its identity key for deduplication
/// against archive imports and OAuth syncs, and optionally attaches the item to a collection.
pub(crate) async fn create_item(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<CreateItemRequest>,
) -> Result<(StatusCode, HeaderMap, Json<CreateManualSavedItemResult>), ApiError> {
    state
        .billing
        .require_pro_entitlement(&state.pool, user.id, "mobile_share")
        .await?;

    // Explicitly enforce Alt write entitlement when saving into an Alt account.
    if let Some(account_id) = payload.account_id {
        let account = resolve_account_by_id(&state.pool, user.id, account_id).await?;
        state
            .billing
            .require_account_write_entitlement(&state.pool, user.id, &account.slot)
            .await?;
    } else {
        let slot = parse_account_slot(payload.account_slot.as_deref())?;
        state
            .billing
            .require_account_write_entitlement(&state.pool, user.id, slot)
            .await?;
    }

    let resolved_url = saved_items_repo::resolve_short_share_url(&payload.url).await;

    let mut result = saved_items_repo::create_manual_saved_item(
        &state.pool,
        user.id,
        CreateManualSavedItemParams {
            url: resolved_url,
            account_id: payload.account_id,
            account_slot: payload.account_slot,
            collection_id: payload.collection_id,
            caption: payload.caption,
            title: payload.title,
        },
    )
    .await?;

    // Best-effort inline YouTube oEmbed lookup (~150-300ms, 3s timeout) so quick-saved
    // YouTube links immediately return their real channel name and video title.
    if result.item.platform == "youtube"
        && (result.item.owner_name.is_none() || result.item.title.is_none())
        && let Some(video_id) = result.item.external_id.clone()
        && let Some(meta) = crate::platforms::youtube::oembed::enrich_single_item(
            &state.pool,
            user.id,
            result.item.id,
            &video_id,
        )
        .await
    {
        if let Some(title) = meta.title {
            result.item.title = Some(title);
        }
        if let Some(author_name) = meta.author_name {
            result.item.owner_name = Some(author_name);
        }
        if let Some(author_url) = meta.author_url {
            result.item.owner_url = Some(author_url);
        }
        if let Some(media) = result
            .item
            .raw_data
            .as_object_mut()
            .and_then(|obj| obj.get_mut("media"))
            .and_then(|v| v.as_array_mut())
            .and_then(|arr| arr.first_mut())
            .and_then(|v| v.as_object_mut())
        {
            if let Some(ref title) = result.item.title {
                media.insert(
                    "alt_text".to_owned(),
                    serde_json::Value::String(title.clone()),
                );
            }
            if let Some(thumb) = meta.thumbnail_url {
                media.insert(
                    "preview_image_url".to_owned(),
                    serde_json::Value::String(thumb),
                );
            }
        }
    }

    // Best-effort background metadata enrichment for quick-saved TikTok links so they
    // gain searchable captions, creators, hashtags, and thumbnails automatically.
    if result.item.platform == "tiktok"
        && result.item.title.is_none()
        && let Some(external_id) = result.item.external_id.clone()
    {
        crate::platforms::tiktok::oembed::spawn_single_item_enrichment(
            state.pool.clone(),
            user.id,
            external_id,
        );
    }

    let status = if result.created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, no_store_headers(), Json(result)))
}

/// Executes a natural-language, context-aware AI search over the signed-in user's saved library.
pub(crate) async fn ai_search_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Json(payload): Json<AiSearchRequest>,
) -> Result<(HeaderMap, Json<AiSearchResponse>), ApiError> {
    let Some(ai_client) = state.ai_search_client.as_ref() else {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AI search is not configured yet. Add GEMINI_API_KEY to backend/.env and restart the backend.",
        ));
    };

    let query = payload.query.trim();
    if query.is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "Enter a question or topic to search with AI.",
        ));
    }
    if query.chars().count() > MAX_AI_SEARCH_QUERY_CHARS {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("AI search query must be {MAX_AI_SEARCH_QUERY_CHARS} characters or fewer."),
        ));
    }

    let platform_filter = parse_optional_platform(payload.platform.as_deref())?;
    let account_slot = parse_account_slot(payload.account_slot.as_deref())?;
    // Validate the account scope before reserving monthly AI search quota so bad requests never
    // consume quota.
    let account_scope = resolve_account_scope(
        &state.pool,
        user.id,
        platform_filter,
        payload.account_id,
        Some(account_slot),
    )
    .await?;
    let keywords = extract_query_keywords(query);

    // Atomically reserve one monthly AI search unit BEFORE calling Gemini so concurrent
    // requests cannot bypass the cap; roll back if candidate loading or Gemini fails.
    let quota = state
        .billing
        .reserve_ai_search_quota(&state.pool, user.id)
        .await?;

    let (candidates, total_count) = match saved_items_repo::list_ai_search_candidates(
        &state.pool,
        user.id,
        platform_filter,
        payload.account_id,
        account_slot,
        &keywords,
        MAX_AI_SEARCH_CANDIDATES,
    )
    .await
    {
        Ok(result) => result,
        Err(error) => {
            state.billing.release_ai_search_quota(&state.pool, &quota).await;
            return Err(error.into());
        }
    };

    let searched_count = candidates.len();
    let outcome = match ai_client.search(query, platform_filter, &candidates).await {
        Ok(outcome) => outcome,
        Err(error) => {
            state.billing.release_ai_search_quota(&state.pool, &quota).await;
            return Err(error.into());
        }
    };

    let cache_hit_pct = if outcome.usage.input_tokens > 0 {
        (outcome.usage.cached_tokens as f64 / outcome.usage.input_tokens as f64) * 100.0
    } else {
        0.0
    };
    tracing::info!(
        model = %outcome.model,
        searched_count,
        total_count,
        match_count = outcome.matches.len(),
        input_tokens = outcome.usage.input_tokens,
        cached_tokens = outcome.usage.cached_tokens,
        output_tokens = outcome.usage.output_tokens,
        cache_hit_pct = format_args!("{cache_hit_pct:.1}%"),
        "Completed Gemini AI search"
    );

    let matched_ids: Vec<Uuid> = outcome.matches.iter().map(|entry| entry.item_id).collect();
    let hydrated =
        match saved_items_repo::fetch_saved_items_by_ids(&state.pool, user.id, &matched_ids).await {
            Ok(rows) => rows,
            Err(error) => {
                state.billing.release_ai_search_quota(&state.pool, &quota).await;
                return Err(error.into());
            }
        };
    let mut by_id: HashMap<Uuid, LibraryItemResponse> = hydrated
        .into_iter()
        .filter(|item| account_scope.matches(item))
        .map(|item| (item.id, item))
        .collect();

    let mut counts = PlatformItemCounts {
        total: 0,
        instagram: 0,
        x: 0,
        youtube: 0,
        pinterest: 0,
        tiktok: 0,
    };
    let mut matches = Vec::with_capacity(outcome.matches.len());
    for ranked in outcome.matches {
        if let Some(item) = by_id.remove(&ranked.item_id) {
            counts.total += 1;
            match item.platform.as_str() {
                "instagram" => counts.instagram += 1,
                "x" => counts.x += 1,
                "youtube" => counts.youtube += 1,
                "pinterest" => counts.pinterest += 1,
                "tiktok" => counts.tiktok += 1,
                _ => {}
            }
            matches.push(AiSearchMatchResponse {
                item,
                reason: ranked.reason,
            });
        }
    }

    Ok((
        no_store_headers(),
        Json(AiSearchResponse {
            query: query.to_owned(),
            answer: outcome.answer,
            matches,
            counts,
            searched_count,
            total_count,
            model: outcome.model,
            input_tokens: outcome.usage.input_tokens,
            cached_tokens: outcome.usage.cached_tokens,
            ai_search_used: quota.used,
            ai_search_limit: quota.limit,
            ai_search_remaining: quota.remaining,
        }),
    ))
}
