//! Best-effort TikTok video caption, creator, and thumbnail enrichment via TikTok's public
//! oEmbed endpoint.
//!
//! TikTok JSON data exports only include video IDs and save timestamps. Enriching newly
//! imported videos via `https://www.tiktok.com/oembed` requires no API key and populates
//! captions, creator handles, and thumbnails so All Saves cards, keyword search, and AI search
//! work cleanly.

use super::model::{TikTokSavedItem, extract_hashtags, tiktok_video_url};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use std::{collections::HashSet, sync::Arc, time::Duration};
use tokio::sync::Semaphore;
use url::Url;

const DEFAULT_OEMBED_BASE_URL: &str = "https://www.tiktok.com/oembed";
const OEMBED_TIMEOUT: Duration = Duration::from_secs(4);
/// Keep concurrency modest because TikTok's oEmbed endpoint throttles burst traffic more
/// aggressively than YouTube's.
const OEMBED_CONCURRENCY: usize = 4;
/// Cap synchronous oEmbed lookups per import so large multi-hundred-video uploads finish
/// swiftly instead of timing out the HTTP upload request.
const MAX_ENRICHMENTS_PER_IMPORT: usize = 150;

#[derive(Debug, Deserialize)]
struct OEmbedResponse {
    title: Option<String>,
    author_name: Option<String>,
    author_url: Option<String>,
    author_unique_id: Option<String>,
    thumbnail_url: Option<String>,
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

/// Enriches missing captions, creator metadata, and thumbnails in-place using TikTok's public
/// oEmbed API.
///
/// Failures (private/deleted videos, rate limits, transient network errors) are silently ignored
/// so imports always complete cleanly with deterministic watch URLs and embeddable video IDs.
pub async fn enrich_missing_metadata(
    items: &mut [TikTokSavedItem],
    already_enriched: &HashSet<String>,
) -> usize {
    enrich_missing_metadata_with_base(items, already_enriched, DEFAULT_OEMBED_BASE_URL).await
}

async fn enrich_missing_metadata_with_base(
    items: &mut [TikTokSavedItem],
    already_enriched: &HashSet<String>,
    oembed_base_url: &str,
) -> usize {
    let indices_to_fetch: Vec<(usize, String)> = items
        .iter()
        .enumerate()
        .filter(|(_, item)| item.title.is_none() && !already_enriched.contains(&item.identity_key))
        .take(MAX_ENRICHMENTS_PER_IMPORT)
        .map(|(idx, item)| (idx, item.canonical_url.clone()))
        .collect();

    if indices_to_fetch.is_empty() {
        return 0;
    }

    let Ok(client) = reqwest::Client::builder()
        .timeout(OEMBED_TIMEOUT)
        .user_agent("SavesCentral/1.0")
        .build()
    else {
        return 0;
    };

    let semaphore = Arc::new(Semaphore::new(OEMBED_CONCURRENCY));
    let mut handles = Vec::with_capacity(indices_to_fetch.len());

    for (idx, video_url) in indices_to_fetch {
        let client = client.clone();
        let semaphore = semaphore.clone();
        let base_url = oembed_base_url.to_owned();
        handles.push(tokio::spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return (idx, None);
            };
            let response = client
                .get(&base_url)
                .query(&[("url", video_url.as_str())])
                .send()
                .await;

            let Ok(resp) = response else {
                return (idx, None);
            };
            if !resp.status().is_success() {
                return (idx, None);
            }
            let parsed = resp.json::<OEmbedResponse>().await.ok();
            (idx, parsed)
        }));
    }

    let mut enriched_count = 0usize;
    for handle in handles {
        let Ok((idx, Some(meta))) = handle.await else {
            continue;
        };
        let item = &mut items[idx];

        let title = meta
            .title
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let author_name = meta
            .author_name
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let author_url = meta
            .author_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let author_username = meta
            .author_unique_id
            .map(|s| s.trim().trim_start_matches('@').to_owned())
            .filter(|s| !s.is_empty())
            .or_else(|| author_url.as_deref().and_then(extract_handle_from_author_url));
        let thumbnail_url = meta
            .thumbnail_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());

        if title.is_some()
            || author_name.is_some()
            || author_username.is_some()
            || thumbnail_url.is_some()
        {
            enriched_count += 1;
        }

        if let Some(ref clean_title) = title {
            item.title = Some(clean_title.clone());
            item.hashtags = extract_hashtags(clean_title);
        }
        if let Some(name) = author_name {
            item.owner_name = Some(name);
        }
        if let Some(handle) = author_username {
            let upgraded_url = tiktok_video_url(&item.external_id, Some(&handle));
            item.owner_username = Some(handle.clone());
            item.owner_url = author_url
                .clone()
                .or_else(|| Some(format!("https://www.tiktok.com/@{handle}")));
            item.url = upgraded_url.clone();
            item.canonical_url = upgraded_url;
        } else if let Some(url) = author_url {
            item.owner_url = Some(url);
        }

        if let Some(thumb) = thumbnail_url
            && let Some(raw_obj) = item.raw_data.as_object_mut()
        {
            raw_obj.insert(
                "media".to_owned(),
                json!([{
                    "media_key": item.external_id,
                    "type": "video",
                    "url": thumb,
                    "preview_image_url": thumb,
                    "alt_text": item.title,
                }]),
            );
        }
    }

    enriched_count
}

fn extract_handle_from_author_url(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw).ok()?;
    parsed
        .path_segments()?
        .find_map(|seg| seg.strip_prefix('@'))
        .filter(|handle| !handle.is_empty())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::Query, http::StatusCode, routing::get};
    use std::collections::HashMap;

    #[tokio::test]
    async fn enriches_public_tiktoks_and_upgrades_canonical_url() {
        let mock_app = Router::new().route(
            "/oembed",
            get(|Query(params): Query<HashMap<String, String>>| async move {
                let url = params.get("url").cloned().unwrap_or_default();
                if url.contains("7709277667589164310") {
                    (
                        StatusCode::OK,
                        Json(json!({
                            "title": "Quick mobility warm-up #gymtips #fitness",
                            "author_name": "Coach Maya",
                            "author_url": "https://www.tiktok.com/@coachmaya",
                            "author_unique_id": "coachmaya",
                            "thumbnail_url": "https://p16-sign.tiktokcdn-us.com/thumb.jpeg"
                        })),
                    )
                } else {
                    (StatusCode::NOT_FOUND, Json(json!({ "message": "not found" })))
                }
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock oEmbed server");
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
                hashtags: Vec::new(),
                owner_name: None,
                owner_username: None,
                owner_url: None,
                saved_at: None,
                raw_data: json!({ "video_id": "6899506427048529153", "is_video": true, "media": [] }),
            },
        ];

        let enriched = enrich_missing_metadata_with_base(
            &mut items,
            &HashSet::new(),
            &format!("http://{addr}/oembed"),
        )
        .await;

        assert_eq!(enriched, 1);
        assert_eq!(
            items[0].title.as_deref(),
            Some("Quick mobility warm-up #gymtips #fitness")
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
        assert!(items[1].title.is_none());

        server.abort();
    }
}
