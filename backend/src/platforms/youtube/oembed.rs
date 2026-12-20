//! Best-effort YouTube video title and channel enrichment via YouTube's public oEmbed endpoint.
//!
//! Google Takeout playlist CSVs only contain `Video ID` and save timestamps. Enriching newly
//! imported videos via `https://www.youtube.com/oembed` requires no API key and populates video
//! titles and channel names so All Saves cards, keyword search, and AI search work cleanly.

use super::model::{YouTubeSavedItem, youtube_watch_url};
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgPool;
use std::{collections::HashSet, sync::Arc, time::Duration};
use tokio::sync::Semaphore;

const DEFAULT_OEMBED_BASE_URL: &str = "https://www.youtube.com/oembed";
const OEMBED_TIMEOUT: Duration = Duration::from_secs(4);
const OEMBED_CONCURRENCY: usize = 8;
/// Cap synchronous oEmbed lookups per import so large multi-thousand-video Takeout uploads
/// finish swiftly instead of timing out the HTTP upload request.
const MAX_ENRICHMENTS_PER_IMPORT: usize = 250;

#[derive(Debug, Deserialize)]
struct OEmbedResponse {
    title: Option<String>,
    author_name: Option<String>,
    author_url: Option<String>,
    thumbnail_url: Option<String>,
}

/// Fetches existing YouTube `identity_key` values that already have a stored title for `user_id`
/// so re-imports never waste network calls re-fetching metadata we already saved.
pub async fn load_already_titled_video_ids(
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
          AND platform = 'youtube'
          AND identity_key = ANY($2::text[])
          AND COALESCE(NULLIF(TRIM(title), ''), NULL) IS NOT NULL
        "#,
    )
    .bind(user_id)
    .bind(identity_keys)
    .fetch_all(pool)
    .await?;

    Ok(existing.into_iter().collect())
}

/// Enriches missing video titles and channel metadata in-place using YouTube's public oEmbed API.
///
/// Failures (private/deleted videos, transient network blips) are silently ignored so imports
/// always complete cleanly with deterministic watch URLs and thumbnails.
pub async fn enrich_missing_metadata(
    items: &mut [YouTubeSavedItem],
    already_titled: &HashSet<String>,
) -> usize {
    enrich_missing_metadata_with_base(items, already_titled, DEFAULT_OEMBED_BASE_URL).await
}

async fn enrich_missing_metadata_with_base(
    items: &mut [YouTubeSavedItem],
    already_titled: &HashSet<String>,
    oembed_base_url: &str,
) -> usize {
    let indices_to_fetch: Vec<(usize, String)> = items
        .iter()
        .enumerate()
        .filter(|(_, item)| item.title.is_none() && !already_titled.contains(&item.identity_key))
        .take(MAX_ENRICHMENTS_PER_IMPORT)
        .map(|(idx, item)| (idx, item.external_id.clone()))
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

    for (idx, video_id) in indices_to_fetch {
        let client = client.clone();
        let semaphore = semaphore.clone();
        let base_url = oembed_base_url.to_owned();
        handles.push(tokio::spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return (idx, None);
            };
            let watch_url = youtube_watch_url(&video_id);
            let response = client
                .get(&base_url)
                .query(&[("url", watch_url.as_str()), ("format", "json")])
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
        let thumbnail_url = meta
            .thumbnail_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());

        if title.is_some() || author_name.is_some() {
            enriched_count += 1;
        }
        if let Some(ref clean_title) = title {
            item.title = Some(clean_title.clone());
            if let Some(media) = item
                .raw_data
                .as_object_mut()
                .and_then(|obj| obj.get_mut("media"))
                .and_then(Value::as_array_mut)
                .and_then(|arr| arr.first_mut())
                .and_then(Value::as_object_mut)
            {
                media.insert("alt_text".to_owned(), Value::String(clean_title.clone()));
                if let Some(ref thumb) = thumbnail_url {
                    media.insert(
                        "preview_image_url".to_owned(),
                        Value::String(thumb.clone()),
                    );
                }
            }
        }
        if let Some(name) = author_name {
            item.owner_name = Some(name);
        }
        if let Some(url) = author_url {
            item.owner_url = Some(url);
        }
    }

    enriched_count
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::Query, http::StatusCode, routing::get};
    use serde_json::json;
    use std::collections::HashMap;

    #[tokio::test]
    async fn enriches_public_videos_and_skips_private_or_already_titled() {
        let mock_app = Router::new().route(
            "/oembed",
            get(|Query(params): Query<HashMap<String, String>>| async move {
                let url = params.get("url").cloned().unwrap_or_default();
                if url.contains("psLc-46GqY0") {
                    (
                        StatusCode::OK,
                        Json(json!({
                            "title": "Building Fast Rust APIs",
                            "author_name": "Systems Weekly",
                            "author_url": "https://www.youtube.com/@systemsweekly",
                            "thumbnail_url": "https://i.ytimg.com/vi/psLc-46GqY0/hqdefault.jpg"
                        })),
                    )
                } else {
                    (StatusCode::UNAUTHORIZED, Json(json!({ "error": "private" })))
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
            YouTubeSavedItem {
                identity_key: "psLc-46GqY0".to_owned(),
                external_id: "psLc-46GqY0".to_owned(),
                url: youtube_watch_url("psLc-46GqY0"),
                canonical_url: youtube_watch_url("psLc-46GqY0"),
                title: None,
                owner_name: None,
                owner_url: None,
                saved_at: None,
                raw_data: json!({
                    "video_id": "psLc-46GqY0",
                    "media": [{"media_key": "psLc-46GqY0", "type": "video", "preview_image_url": "https://i.ytimg.com/vi/psLc-46GqY0/hqdefault.jpg", "alt_text": null}]
                }),
            },
            YouTubeSavedItem {
                identity_key: "private_vid1".to_owned(),
                external_id: "private_vid1".to_owned(),
                url: youtube_watch_url("private_vid1"),
                canonical_url: youtube_watch_url("private_vid1"),
                title: None,
                owner_name: None,
                owner_url: None,
                saved_at: None,
                raw_data: json!({ "video_id": "private_vid1", "media": [] }),
            },
        ];

        let enriched = enrich_missing_metadata_with_base(
            &mut items,
            &HashSet::new(),
            &format!("http://{addr}/oembed"),
        )
        .await;

        assert_eq!(enriched, 1);
        assert_eq!(items[0].title.as_deref(), Some("Building Fast Rust APIs"));
        assert_eq!(items[0].owner_name.as_deref(), Some("Systems Weekly"));
        assert_eq!(
            items[0].owner_url.as_deref(),
            Some("https://www.youtube.com/@systemsweekly")
        );
        assert_eq!(
            items[0].raw_data["media"][0]["alt_text"],
            "Building Fast Rust APIs"
        );
        assert!(items[1].title.is_none());

        server.abort();
    }
}
