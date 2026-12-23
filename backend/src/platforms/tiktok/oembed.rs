//! Best-effort TikTok video metadata enrichment from TikTok's public watch-page
//! `__UNIVERSAL_DATA_FOR_REHYDRATION__` payload.
//!
//! TikTok's `oembed` endpoint now omits `title`, `author_name`, `author_unique_id`, and
//! `thumbnail_url` (returning only the player `<iframe>` HTML). The public watch page at
//! `https://www.tiktok.com/@/video/<ID>` embeds a structured JSON payload containing the full
//! video caption (`desc`), creator handle/name, `#hashtags` (`challenges`), on-screen sticker
//! text (`stickersOnItem`), location (`poi`), topic labels (`diversificationLabels`), and cover
//! thumbnail—requiring zero API keys and zero LLM tokens.
//!
//! Imports enrich the newest items synchronously so the top of the library is immediately rich,
//! then hand off any remaining unenriched items to a polite, deduplicated background task that
//! persists updates to PostgreSQL in chunks.

use super::model::{TikTokSavedItem, extract_hashtags, tiktok_video_url};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::HashSet,
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::Semaphore;

const DEFAULT_WATCH_BASE_URL: &str = "https://www.tiktok.com/@/video";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);
const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/// Concurrency and cap for synchronous enrichment during `POST /api/v1/imports/tiktok` so large
/// multi-hundred-video uploads finish quickly without timing out the HTTP response.
const INLINE_CONCURRENCY: usize = 6;
const MAX_INLINE_ENRICHMENTS: usize = 36;

/// Concurrency, batch size, and inter-batch pause for the background backfill worker so all
/// remaining unenriched TikTok favorites get populated politely without hammering TikTok.
const BACKGROUND_CONCURRENCY: usize = 4;
const BACKGROUND_BATCH_SIZE: usize = 24;
const BACKGROUND_BATCH_DELAY: Duration = Duration::from_millis(180);

const REHYDRATION_SCRIPT_MARKER: &str = r#"id="__UNIVERSAL_DATA_FOR_REHYDRATION__""#;
const MAX_STICKER_CHARS: usize = 220;

/// Extracted metadata for a single public TikTok post (video or photo slideshow).
#[derive(Debug, Clone, Default)]
pub struct TikTokPageMetadata {
    pub title: Option<String>,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
    pub thumbnail_url: Option<String>,
    pub media_alt_text: Option<String>,
    pub is_video: bool,
    pub labels: Vec<String>,
    pub poi_name: Option<String>,
}

/// Target descriptor for background enrichment of an already-persisted TikTok row.
#[derive(Debug, Clone)]
pub struct PendingTikTokEnrichment {
    pub identity_key: String,
    pub external_id: String,
}

fn active_backfill_users() -> &'static Mutex<HashSet<i64>> {
    static ACTIVE: OnceLock<Mutex<HashSet<i64>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashSet::new()))
}

struct BackfillGuard {
    user_id: i64,
}

impl Drop for BackfillGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = active_backfill_users().lock() {
            set.remove(&self.user_id);
        }
    }
}

/// Fetches existing TikTok `identity_key` values that already have stored metadata for `user_id`
/// so re-imports never waste network calls re-fetching videos we already enriched.
pub async fn load_already_enriched_video_ids(
    pool: &PgPool,
    user_id: i64,
    identity_keys: &[String],
) -> Result<HashSet<String>, sqlx::Error> {
    if identity_keys.is_empty() {
        return Ok(HashSet::new());
    }

    let existing: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT identity_key
        FROM saved_items
        WHERE user_id = $1
          AND platform = 'tiktok'
          AND identity_key = ANY($2::text[])
          AND (
              COALESCE(NULLIF(TRIM(title), ''), NULL) IS NOT NULL
              OR COALESCE(NULLIF(TRIM(owner_username), ''), NULL) IS NOT NULL
          )
        "#,
    )
    .bind(user_id)
    .bind(identity_keys)
    .fetch_all(pool)
    .await?;

    Ok(existing.into_iter().collect())
}

/// Enriches up to `MAX_INLINE_ENRICHMENTS` newly imported TikTok items synchronously in-place
/// and returns `(enriched_count, remaining_targets)` so the caller can hand off any leftover
/// unenriched videos to [`spawn_background_enrichment`] after persisting the batch.
pub async fn enrich_missing_metadata(
    items: &mut [TikTokSavedItem],
    already_enriched: &HashSet<String>,
) -> (usize, Vec<PendingTikTokEnrichment>) {
    enrich_missing_metadata_with_base(
        items,
        already_enriched,
        DEFAULT_WATCH_BASE_URL,
        MAX_INLINE_ENRICHMENTS,
    )
    .await
}

async fn enrich_missing_metadata_with_base(
    items: &mut [TikTokSavedItem],
    already_enriched: &HashSet<String>,
    watch_base_url: &str,
    inline_cap: usize,
) -> (usize, Vec<PendingTikTokEnrichment>) {
    let mut unenriched_indices: Vec<(usize, String)> = Vec::new();
    for (idx, item) in items.iter().enumerate() {
        if item.title.is_none()
            && item.owner_username.is_none()
            && !already_enriched.contains(&item.identity_key)
        {
            unenriched_indices.push((idx, item.external_id.clone()));
        }
    }

    if unenriched_indices.is_empty() {
        return (0, Vec::new());
    }

    let split_at = unenriched_indices.len().min(inline_cap);
    let remaining: Vec<PendingTikTokEnrichment> = unenriched_indices[split_at..]
        .iter()
        .map(|(idx, video_id)| PendingTikTokEnrichment {
            identity_key: items[*idx].identity_key.clone(),
            external_id: video_id.clone(),
        })
        .collect();
    let inline_batch = &unenriched_indices[..split_at];

    let Some(client) = build_http_client() else {
        return (0, remaining);
    };

    let semaphore = Arc::new(Semaphore::new(INLINE_CONCURRENCY));
    let mut handles = Vec::with_capacity(inline_batch.len());

    for &(idx, ref video_id) in inline_batch {
        let client = client.clone();
        let semaphore = semaphore.clone();
        let url = format!("{}/{video_id}", watch_base_url.trim_end_matches('/'));
        handles.push(tokio::spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return (idx, None);
            };
            let meta = fetch_video_metadata(&client, &url).await;
            (idx, meta)
        }));
    }

    let mut enriched_count = 0usize;
    for handle in handles {
        let Ok((idx, Some(meta))) = handle.await else {
            continue;
        };
        if apply_metadata_to_item(&mut items[idx], meta) {
            enriched_count += 1;
        }
    }

    (enriched_count, remaining)
}

/// Spawns a non-blocking background worker to enrich remaining unenriched TikTok saves for
/// `user_id` and persist updates to PostgreSQL in chunks.
///
/// Deduplicated per `user_id` so concurrent re-imports never run overlapping backfill loops.
pub fn spawn_background_enrichment(
    pool: PgPool,
    user_id: i64,
    targets: Vec<PendingTikTokEnrichment>,
) {
    if targets.is_empty() {
        return;
    }

    let acquired = active_backfill_users()
        .lock()
        .map(|mut set| set.insert(user_id))
        .unwrap_or(false);
    if !acquired {
        tracing::info!(
            user_id,
            queued = targets.len(),
            "Skipping duplicate TikTok background enrichment; worker already running for user"
        );
        return;
    }

    tokio::spawn(async move {
        let _guard = BackfillGuard { user_id };
        let Some(client) = build_http_client() else {
            tracing::warn!(user_id, "Could not build HTTP client for TikTok background enrichment");
            return;
        };

        let total_targets = targets.len();
        let mut total_enriched = 0usize;
        let semaphore = Arc::new(Semaphore::new(BACKGROUND_CONCURRENCY));

        tracing::info!(
            user_id,
            total_targets,
            "Started TikTok background metadata enrichment"
        );

        for (chunk_idx, chunk) in targets.chunks(BACKGROUND_BATCH_SIZE).enumerate() {
            if chunk_idx > 0 {
                tokio::time::sleep(BACKGROUND_BATCH_DELAY).await;
            }

            let mut handles = Vec::with_capacity(chunk.len());
            for target in chunk {
                let client = client.clone();
                let semaphore = semaphore.clone();
                let identity_key = target.identity_key.clone();
                let external_id = target.external_id.clone();
                let url = format!("{DEFAULT_WATCH_BASE_URL}/{external_id}");
                handles.push(tokio::spawn(async move {
                    let Ok(_permit) = semaphore.acquire_owned().await else {
                        return None;
                    };
                    let meta = fetch_video_metadata(&client, &url).await?;
                    Some((identity_key, external_id, meta))
                }));
            }

            let mut enriched_rows: Vec<(String, String, TikTokPageMetadata)> = Vec::new();
            for handle in handles {
                if let Ok(Some(entry)) = handle.await {
                    enriched_rows.push(entry);
                }
            }

            if !enriched_rows.is_empty() {
                match persist_enriched_chunk(&pool, user_id, &enriched_rows).await {
                    Ok(updated) => {
                        total_enriched += updated;
                    }
                    Err(error) => {
                        tracing::warn!(
                            user_id,
                            chunk_idx,
                            error = %error,
                            "Failed to persist TikTok background enrichment chunk"
                        );
                    }
                }
            }
        }

        tracing::info!(
            user_id,
            total_targets,
            total_enriched,
            "Completed TikTok background metadata enrichment"
        );
    });
}

/// Enriches a single manually quick-saved TikTok item in the background without delaying the
/// `POST /api/v1/items` response.
pub fn spawn_single_item_enrichment(pool: PgPool, user_id: i64, external_id: String) {
    let identity_key = format!("tiktok:{external_id}");
    tokio::spawn(async move {
        let Some(client) = build_http_client() else {
            return;
        };
        let url = format!("{DEFAULT_WATCH_BASE_URL}/{external_id}");
        let Some(meta) = fetch_video_metadata(&client, &url).await else {
            return;
        };
        let rows = vec![(identity_key, external_id, meta)];
        if let Err(error) = persist_enriched_chunk(&pool, user_id, &rows).await {
            tracing::warn!(
                user_id,
                error = %error,
                "Failed to persist single TikTok item enrichment"
            );
        }
    });
}

fn build_http_client() -> Option<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .user_agent(BROWSER_USER_AGENT)
        .build()
        .ok()
}

async fn fetch_video_metadata(
    client: &reqwest::Client,
    watch_url: &str,
) -> Option<TikTokPageMetadata> {
    let response = client
        .get(watch_url)
        .header("Accept", "text/html,application/xhtml+xml")
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let html = response.text().await.ok()?;
    parse_metadata_from_watch_html(&html)
}

/// Parses TikTok's `__UNIVERSAL_DATA_FOR_REHYDRATION__` JSON script embedded in the watch page.
pub fn parse_metadata_from_watch_html(html: &str) -> Option<TikTokPageMetadata> {
    let json_slice = extract_rehydration_script_json(html)?;
    let root: Value = serde_json::from_str(json_slice).ok()?;

    let item = root
        .get("__DEFAULT_SCOPE__")
        .and_then(|s| s.get("webapp.video-detail"))
        .and_then(|vd| vd.get("itemInfo"))
        .and_then(|info| info.get("itemStruct"))?;

    let desc = item
        .get("desc")
        .and_then(Value::as_str)
        .map(collapse_whitespace)
        .filter(|s| !s.is_empty());

    let author = item.get("author");
    let owner_username = author
        .and_then(|a| a.get("uniqueId"))
        .and_then(Value::as_str)
        .map(|s| s.trim().trim_start_matches('@').to_owned())
        .filter(|s| !s.is_empty());
    let owner_name = author
        .and_then(|a| a.get("nickname"))
        .and_then(Value::as_str)
        .map(collapse_whitespace)
        .filter(|s| !s.is_empty());
    let owner_url = owner_username
        .as_deref()
        .map(|u| format!("https://www.tiktok.com/@{u}"));

    // Collect deduped hashtags from structured `challenges` + `#tags` in `desc`.
    let mut seen_tags = HashSet::new();
    let mut hashtags = Vec::new();
    if let Some(challenges) = item.get("challenges").and_then(Value::as_array) {
        for ch in challenges {
            if let Some(tag) = ch
                .get("title")
                .and_then(Value::as_str)
                .map(|s| s.trim().trim_start_matches('#'))
                .filter(|s| !s.is_empty())
                && seen_tags.insert(tag.to_lowercase())
            {
                hashtags.push(tag.to_owned());
            }
        }
    }
    if let Some(ref text) = desc {
        for tag in extract_hashtags(text) {
            if seen_tags.insert(tag.to_lowercase()) {
                hashtags.push(tag);
            }
        }
    }

    // Collect on-screen sticker text (`stickersOnItem[*].stickerText[*]`).
    let mut sticker_parts: Vec<String> = Vec::new();
    let mut seen_stickers = HashSet::new();
    if let Some(stickers) = item.get("stickersOnItem").and_then(Value::as_array) {
        for sticker in stickers {
            if let Some(lines) = sticker.get("stickerText").and_then(Value::as_array) {
                for line in lines {
                    if let Some(cleaned) = line
                        .as_str()
                        .map(collapse_whitespace)
                        .filter(|s| !s.is_empty())
                        && seen_stickers.insert(cleaned.to_lowercase())
                    {
                        sticker_parts.push(cleaned);
                    }
                }
            }
        }
    }
    let sticker_text = if sticker_parts.is_empty() {
        None
    } else {
        Some(truncate_chars(&sticker_parts.join(" · "), MAX_STICKER_CHARS))
    };

    // Collect place / restaurant metadata (`poi`).
    let poi_obj = item.get("poi");
    let poi_name = poi_obj
        .and_then(|p| p.get("name"))
        .and_then(Value::as_str)
        .map(collapse_whitespace)
        .filter(|s| !s.is_empty());
    let poi_city = poi_obj
        .and_then(|p| p.get("city"))
        .and_then(Value::as_str)
        .map(collapse_whitespace)
        .filter(|s| !s.is_empty());
    let poi_category = poi_obj
        .and_then(|p| p.get("ttTypeNameTiny").or_else(|| p.get("category")))
        .and_then(Value::as_str)
        .map(collapse_whitespace)
        .filter(|s| !s.is_empty());
    let poi_summary = poi_name.as_ref().map(|name| {
        let mut details = Vec::new();
        if let Some(city) = poi_city.as_deref()
            && !name.to_lowercase().contains(&city.to_lowercase())
        {
            details.push(city);
        }
        if let Some(cat) = poi_category.as_deref() {
            details.push(cat);
        }
        if details.is_empty() {
            format!("📍 {name}")
        } else {
            format!("📍 {name} ({})", details.join(" · "))
        }
    });

    // Collect deduped topic labels + suggested search words for semantic/AI search context.
    let mut labels = Vec::new();
    let mut seen_labels = HashSet::new();
    if let Some(arr) = item.get("diversificationLabels").and_then(Value::as_array) {
        for entry in arr {
            if let Some(label) = entry
                .as_str()
                .map(collapse_whitespace)
                .filter(|s| !s.is_empty())
                && seen_labels.insert(label.to_lowercase())
            {
                labels.push(label);
            }
        }
    }
    if let Some(arr) = item.get("suggestedWords").and_then(Value::as_array) {
        for entry in arr.iter().take(5) {
            if let Some(word) = entry
                .as_str()
                .map(collapse_whitespace)
                .filter(|s| !s.is_empty())
                && seen_labels.insert(word.to_lowercase())
            {
                labels.push(word);
            }
        }
    }

    // Build concise secondary `caption` from on-screen stickers and POI (avoiding duplicating `desc`).
    let mut caption_parts = Vec::new();
    if let Some(stickers) = sticker_text {
        let duplicated = desc
            .as_deref()
            .is_some_and(|d| d.to_lowercase().contains(&stickers.to_lowercase()));
        if !duplicated {
            caption_parts.push(stickers);
        }
    }
    if let Some(poi) = poi_summary {
        let duplicated = poi_name
            .as_deref()
            .zip(desc.as_deref())
            .is_some_and(|(name, d)| d.to_lowercase().contains(&name.to_lowercase()));
        if !duplicated {
            caption_parts.push(poi);
        }
    }
    // If both `desc` and stickers/POI are empty, fall back to topic labels so the item isn't blank.
    if desc.is_none() && caption_parts.is_empty() && !labels.is_empty() {
        caption_parts.push(labels.join(" · "));
    }
    let caption = if caption_parts.is_empty() {
        None
    } else {
        Some(caption_parts.join(" — "))
    };

    // Extract thumbnail URL (photo carousel first image, else video originCover/cover).
    let image_post_thumb = item
        .get("imagePost")
        .and_then(|ip| ip.get("images"))
        .and_then(Value::as_array)
        .and_then(|imgs| imgs.first())
        .and_then(|img| img.get("imageURL"))
        .and_then(|u| u.get("urlList"))
        .and_then(Value::as_array)
        .and_then(|list| list.first())
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let video_thumb = item
        .get("video")
        .and_then(|v| v.get("originCover").or_else(|| v.get("cover")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let is_video = image_post_thumb.is_none();
    let thumbnail_url = image_post_thumb.or(video_thumb);

    // Store topic labels cleanly in `media[0].alt_text` so Gemini AI search picks them up
    // without cluttering card captions.
    let media_alt_text = if !labels.is_empty() {
        Some(labels.join(", "))
    } else {
        desc.clone()
    };

    if desc.is_none()
        && caption.is_none()
        && owner_username.is_none()
        && owner_name.is_none()
        && thumbnail_url.is_none()
    {
        return None;
    }

    Some(TikTokPageMetadata {
        title: desc,
        caption,
        hashtags,
        owner_name,
        owner_username,
        owner_url,
        thumbnail_url,
        media_alt_text,
        is_video,
        labels,
        poi_name,
    })
}

fn extract_rehydration_script_json(html: &str) -> Option<&str> {
    let marker_pos = html.find(REHYDRATION_SCRIPT_MARKER)?;
    let after_marker = &html[marker_pos + REHYDRATION_SCRIPT_MARKER.len()..];
    let gt_pos = after_marker.find('>')?;
    let body = &after_marker[gt_pos + 1..];
    let end_pos = body.find("</script>")?;
    let trimmed = body[..end_pos].trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn apply_metadata_to_item(item: &mut TikTokSavedItem, meta: TikTokPageMetadata) -> bool {
    let has_useful = meta.title.is_some()
        || meta.caption.is_some()
        || meta.owner_username.is_some()
        || meta.owner_name.is_some()
        || meta.thumbnail_url.is_some();
    if !has_useful {
        return false;
    }

    if let Some(title) = meta.title {
        item.title = Some(title);
    }
    if let Some(caption) = meta.caption {
        item.caption = Some(caption);
    }
    if !meta.hashtags.is_empty() {
        item.hashtags = meta.hashtags;
    }
    if let Some(name) = meta.owner_name {
        item.owner_name = Some(name);
    }
    if let Some(handle) = meta.owner_username {
        let upgraded = tiktok_video_url(&item.external_id, Some(&handle));
        item.owner_username = Some(handle.clone());
        item.owner_url = meta
            .owner_url
            .or_else(|| Some(format!("https://www.tiktok.com/@{handle}")));
        item.url = upgraded.clone();
        item.canonical_url = upgraded;
    } else if let Some(url) = meta.owner_url {
        item.owner_url = Some(url);
    }

    if let Some(raw_obj) = item.raw_data.as_object_mut() {
        raw_obj.insert("is_video".to_owned(), Value::Bool(meta.is_video));
        if !meta.labels.is_empty() {
            raw_obj.insert("labels".to_owned(), json!(meta.labels));
        }
        if let Some(poi) = meta.poi_name {
            raw_obj.insert("poi_name".to_owned(), Value::String(poi));
        }
        if let Some(thumb) = meta.thumbnail_url {
            raw_obj.insert(
                "media".to_owned(),
                json!([{
                    "media_key": item.external_id,
                    "type": if meta.is_video { "video" } else { "photo" },
                    "url": thumb,
                    "preview_image_url": thumb,
                    "alt_text": meta.media_alt_text,
                }]),
            );
        }
    }

    true
}

async fn persist_enriched_chunk(
    pool: &PgPool,
    user_id: i64,
    rows: &[(String, String, TikTokPageMetadata)],
) -> Result<usize, sqlx::Error> {
    let len = rows.len();
    let mut identity_keys = Vec::with_capacity(len);
    let mut urls: Vec<Option<String>> = Vec::with_capacity(len);
    let mut canonical_urls: Vec<Option<String>> = Vec::with_capacity(len);
    let mut titles: Vec<Option<String>> = Vec::with_capacity(len);
    let mut captions: Vec<Option<String>> = Vec::with_capacity(len);
    let mut hashtags_json: Vec<Value> = Vec::with_capacity(len);
    let mut owner_names: Vec<Option<String>> = Vec::with_capacity(len);
    let mut owner_usernames: Vec<Option<String>> = Vec::with_capacity(len);
    let mut owner_urls: Vec<Option<String>> = Vec::with_capacity(len);
    let mut raw_patches: Vec<Value> = Vec::with_capacity(len);

    for (identity_key, external_id, meta) in rows {
        identity_keys.push(identity_key.clone());
        let upgraded_url = meta
            .owner_username
            .as_deref()
            .map(|u| tiktok_video_url(external_id, Some(u)));
        urls.push(upgraded_url.clone());
        canonical_urls.push(upgraded_url);
        titles.push(meta.title.clone());
        captions.push(meta.caption.clone());
        hashtags_json.push(Value::Array(
            meta.hashtags.iter().cloned().map(Value::String).collect(),
        ));
        owner_names.push(meta.owner_name.clone());
        owner_usernames.push(meta.owner_username.clone());
        owner_urls.push(meta.owner_url.clone());

        let mut patch = serde_json::Map::new();
        patch.insert("is_video".to_owned(), Value::Bool(meta.is_video));
        if !meta.labels.is_empty() {
            patch.insert("labels".to_owned(), json!(meta.labels));
        }
        if let Some(ref poi) = meta.poi_name {
            patch.insert("poi_name".to_owned(), Value::String(poi.clone()));
        }
        if let Some(ref thumb) = meta.thumbnail_url {
            patch.insert(
                "media".to_owned(),
                json!([{
                    "media_key": external_id,
                    "type": if meta.is_video { "video" } else { "photo" },
                    "url": thumb,
                    "preview_image_url": thumb,
                    "alt_text": meta.media_alt_text,
                }]),
            );
        }
        raw_patches.push(Value::Object(patch));
    }

    let result = sqlx::query(
        r#"
        UPDATE saved_items AS si
        SET url = COALESCE(u.url, si.url),
            canonical_url = COALESCE(u.canonical_url, si.canonical_url),
            title = COALESCE(u.title, si.title),
            caption = COALESCE(u.caption, si.caption),
            hashtags = CASE
                WHEN jsonb_array_length(u.hashtags_json) > 0
                    THEN ARRAY(SELECT jsonb_array_elements_text(u.hashtags_json))
                ELSE si.hashtags
            END,
            owner_name = COALESCE(u.owner_name, si.owner_name),
            owner_username = COALESCE(u.owner_username, si.owner_username),
            owner_url = COALESCE(u.owner_url, si.owner_url),
            raw_data = si.raw_data || u.raw_patch,
            updated_at = NOW()
        FROM UNNEST(
            $2::text[],
            $3::text[],
            $4::text[],
            $5::text[],
            $6::text[],
            $7::jsonb[],
            $8::text[],
            $9::text[],
            $10::text[],
            $11::jsonb[]
        ) AS u(
            identity_key, url, canonical_url, title, caption,
            hashtags_json, owner_name, owner_username, owner_url, raw_patch
        )
        WHERE si.user_id = $1
          AND si.platform = 'tiktok'
          AND si.identity_key = u.identity_key
        "#,
    )
    .bind(user_id)
    .bind(&identity_keys)
    .bind(&urls)
    .bind(&canonical_urls)
    .bind(&titles)
    .bind(&captions)
    .bind(&hashtags_json)
    .bind(&owner_names)
    .bind(&owner_usernames)
    .bind(&owner_urls)
    .bind(&raw_patches)
    .execute(pool)
    .await?;

    Ok(result.rows_affected() as usize)
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    if input.chars().count() <= max_chars {
        return input.to_owned();
    }
    let mut out: String = input.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, extract::Path, http::StatusCode, response::Html, routing::get};

    #[test]
    fn parses_rehydration_script_with_desc_stickers_poi_labels_and_cover() {
        let html = r#"
        <html><head><title>TikTok</title></head><body>
        <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{
          "__DEFAULT_SCOPE__": {
            "webapp.video-detail": {
              "statusCode": 0,
              "itemInfo": {
                "itemStruct": {
                  "desc": "Best bootcut jeans under £50 #denim #mensfashion",
                  "author": { "uniqueId": "styleguide", "nickname": "Style Guide" },
                  "challenges": [
                    { "title": "denim" },
                    { "title": "bootcutjeans" }
                  ],
                  "stickersOnItem": [
                    { "stickerText": ["Top 3 bootcut jeans for tall guys"] }
                  ],
                  "poi": {
                    "name": "Soho Vintage",
                    "city": "London",
                    "ttTypeNameTiny": "Clothing Store"
                  },
                  "diversificationLabels": ["Outfit", "Beauty & Style", "Outfit"],
                  "video": {
                    "originCover": "https://p16-sign.tiktokcdn.com/origin-cover.jpeg"
                  }
                }
              }
            }
          }
        }</script>
        </body></html>
        "#;

        let meta = parse_metadata_from_watch_html(html).expect("should parse rehydration JSON");
        assert_eq!(
            meta.title.as_deref(),
            Some("Best bootcut jeans under £50 #denim #mensfashion")
        );
        assert_eq!(
            meta.caption.as_deref(),
            Some("Top 3 bootcut jeans for tall guys — 📍 Soho Vintage (London · Clothing Store)")
        );
        assert_eq!(meta.hashtags, vec!["denim", "bootcutjeans", "mensfashion"]);
        assert_eq!(meta.owner_username.as_deref(), Some("styleguide"));
        assert_eq!(meta.owner_name.as_deref(), Some("Style Guide"));
        assert_eq!(
            meta.thumbnail_url.as_deref(),
            Some("https://p16-sign.tiktokcdn.com/origin-cover.jpeg")
        );
        assert_eq!(meta.media_alt_text.as_deref(), Some("Outfit, Beauty & Style"));
        assert!(meta.is_video);
    }

    #[tokio::test]
    async fn enriches_inline_cap_and_returns_remaining_targets_for_background() {
        let mock_app = Router::new().route(
            "/video/{id}",
            get(|Path(id): Path<String>| async move {
                if id == "7709277667589164310" {
                    (
                        StatusCode::OK,
                        Html(
                            r#"<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{"__DEFAULT_SCOPE__":{"webapp.video-detail":{"itemInfo":{"itemStruct":{"desc":"Quick mobility warm-up #gymtips","author":{"uniqueId":"coachmaya","nickname":"Coach Maya"},"challenges":[{"title":"gymtips"},{"title":"fitness"}],"diversificationLabels":["Fitness"],"video":{"originCover":"https://p16-sign.tiktokcdn-us.com/thumb.jpeg"}}}}}}</script></html>"#
                                .to_owned(),
                        ),
                    )
                } else {
                    (StatusCode::NOT_FOUND, Html("not found".to_owned()))
                }
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock TikTok watch server");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let mut items = vec![
            TikTokSavedItem {
                identity_key: "tiktok:7709277667589164310".to_owned(),
                external_id: "7709277667589164310".to_owned(),
                url: tiktok_video_url("7709277667589164310", None),
                canonical_url: tiktok_video_url("7709277667589164310", None),
                title: None,
                caption: None,
                hashtags: Vec::new(),
                owner_name: None,
                owner_username: None,
                owner_url: None,
                saved_at: None,
                raw_data: json!({ "video_id": "7709277667589164310", "is_video": true, "media": [] }),
            },
            TikTokSavedItem {
                identity_key: "tiktok:6899506427048529153".to_owned(),
                external_id: "6899506427048529153".to_owned(),
                url: tiktok_video_url("6899506427048529153", None),
                canonical_url: tiktok_video_url("6899506427048529153", None),
                title: None,
                caption: None,
                hashtags: Vec::new(),
                owner_name: None,
                owner_username: None,
                owner_url: None,
                saved_at: None,
                raw_data: json!({ "video_id": "6899506427048529153", "is_video": true, "media": [] }),
            },
        ];

        let (enriched, remaining) = enrich_missing_metadata_with_base(
            &mut items,
            &HashSet::new(),
            &format!("http://{addr}/video"),
            1,
        )
        .await;

        assert_eq!(enriched, 1);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].external_id, "6899506427048529153");
        assert_eq!(
            items[0].title.as_deref(),
            Some("Quick mobility warm-up #gymtips")
        );
        assert_eq!(items[0].hashtags, vec!["gymtips", "fitness"]);
        assert_eq!(items[0].owner_name.as_deref(), Some("Coach Maya"));
        assert_eq!(items[0].owner_username.as_deref(), Some("coachmaya"));
        assert_eq!(
            items[0].canonical_url,
            "https://www.tiktok.com/@coachmaya/video/7709277667589164310"
        );
        assert_eq!(
            items[0].raw_data["media"][0]["preview_image_url"],
            "https://p16-sign.tiktokcdn-us.com/thumb.jpeg"
        );
        assert_eq!(items[0].raw_data["media"][0]["alt_text"], "Fitness");

        server.abort();
    }
}
