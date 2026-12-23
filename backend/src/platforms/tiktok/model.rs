//! Parsing and normalization for TikTok JSON data exports (`user_data_tiktok.json`).
//!
//! TikTok's "Download your data" JSON export places bookmarks under `"Likes and Favorites"`
//! (or `"Activity"` in older exports). Only **Favorite Videos** (`Favorite Videos.FavoriteVideoList`)
//! and **Favorite Collections** (`Favorite Collection.FavoriteCollectionList`) are imported:
//! - Liked videos (`Like List`), Favorite Sounds, and Favorite Hashtags are intentionally skipped.
//! - TikTok does not export which videos belong to which collection, so imported videos start
//!   unassigned in the virtual `Other` collection while the user's collection names are pre-created
//!   empty so they can organize right away without re-typing folders.

use chrono::{DateTime, NaiveDateTime, Utc};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use url::Url;

/// A single uploaded TikTok JSON export file.
#[derive(Debug, Clone)]
pub struct TikTokUploadedFile {
    pub filename: String,
    pub bytes: Vec<u8>,
}

/// Normalized TikTok favorite video ready for persistence in `saved_items`.
#[derive(Debug, Clone)]
pub struct TikTokSavedItem {
    pub identity_key: String,
    pub external_id: String,
    pub url: String,
    pub canonical_url: String,
    pub title: Option<String>,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
    pub raw_data: Value,
}

/// Normalized TikTok favorite collection ready for persistence in `collections`.
///
/// TikTok exports collection names and creation dates without item memberships, so collections
/// are created empty ready for manual organization.
#[derive(Debug, Clone)]
pub struct TikTokCollection {
    pub name: String,
    pub source_name: String,
    pub updated_at_source: Option<DateTime<Utc>>,
    pub raw_data: Value,
}

/// Parsed output from a TikTok JSON export import.
#[derive(Debug, Clone)]
pub struct TikTokImport {
    pub items: Vec<TikTokSavedItem>,
    pub collections: Vec<TikTokCollection>,
    pub discrepancies: Vec<Value>,
}

/// Builds a canonical TikTok watch URL from a numeric video ID and optional creator handle.
pub fn tiktok_video_url(video_id: &str, owner_username: Option<&str>) -> String {
    match owner_username.map(str::trim).filter(|u| !u.is_empty()) {
        Some(handle) => {
            let clean = handle.trim_start_matches('@');
            format!("https://www.tiktok.com/@{clean}/video/{video_id}")
        }
        None => format!("https://www.tiktok.com/video/{video_id}"),
    }
}

/// Extracts a numeric TikTok video ID and optional `@username` from a TikTok export or share URL.
///
/// Supports `www.tiktokv.com/share/video/<ID>/`, `www.tiktok.com/@user/video/<ID>`,
/// `www.tiktok.com/@user/photo/<ID>`, `www.tiktok.com/video/<ID>`, and `m.tiktok.com/v/<ID>.html`.
pub fn parse_tiktok_video_url(raw_url: &str) -> Option<(String, Option<String>)> {
    let parsed = Url::parse(raw_url.trim()).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let is_tiktok_host = matches!(
        host.as_str(),
        "tiktok.com"
            | "www.tiktok.com"
            | "m.tiktok.com"
            | "tiktokv.com"
            | "www.tiktokv.com"
    );
    if !is_tiktok_host {
        return None;
    }

    let segments: Vec<&str> = parsed
        .path_segments()?
        .filter(|seg| !seg.is_empty())
        .collect();

    let owner_username = segments
        .first()
        .copied()
        .and_then(|seg| seg.strip_prefix('@'))
        .filter(|handle| !handle.is_empty())
        .map(str::to_owned);

    // Standard patterns: /share/video/<ID>/, /@user/video/<ID>, /@user/photo/<ID>, /video/<ID>
    if let Some(id) = segments
        .windows(2)
        .find(|pair| matches!(pair[0], "video" | "photo"))
        .map(|pair| pair[1].trim_end_matches(".html"))
        .filter(|id| is_valid_tiktok_id(id))
    {
        return Some((id.to_owned(), owner_username));
    }

    // Mobile web pattern: /v/<ID>.html
    if let Some(id) = segments
        .windows(2)
        .find(|pair| pair[0] == "v")
        .map(|pair| pair[1].trim_end_matches(".html"))
        .filter(|id| is_valid_tiktok_id(id))
    {
        return Some((id.to_owned(), owner_username));
    }

    None
}

/// Extracts normalized lowercase `#hashtags` from a TikTok video caption/title.
pub fn extract_hashtags(text: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut tags = Vec::new();
    for token in text.split_whitespace() {
        let Some(rest) = token.strip_prefix('#') else {
            continue;
        };
        let cleaned: String = rest
            .chars()
            .take_while(|ch| ch.is_alphanumeric() || *ch == '_')
            .collect();
        if cleaned.is_empty() {
            continue;
        }
        let lower = cleaned.to_lowercase();
        if seen.insert(lower) {
            tags.push(cleaned);
        }
    }
    tags
}

/// Parses one or more uploaded TikTok JSON export files (`user_data_tiktok.json`) into
/// deduplicated favorite videos, empty favorite collections, and non-fatal discrepancies.
pub fn parse(files: Vec<TikTokUploadedFile>) -> Result<TikTokImport, String> {
    if files.is_empty() {
        return Err("Upload your TikTok user_data_tiktok.json export file.".to_owned());
    }

    let mut items_by_id: HashMap<String, TikTokSavedItem> = HashMap::new();
    let mut item_order: Vec<String> = Vec::new();
    let mut collections_by_lower: HashMap<String, usize> = HashMap::new();
    let mut collections: Vec<TikTokCollection> = Vec::new();
    let mut discrepancies: Vec<Value> = Vec::new();

    for file in files {
        let basename = extract_basename(&file.filename);
        let text = decode_utf8_json(&file.bytes)
            .map_err(|err| format!("{basename} is not valid UTF-8 JSON: {err}"))?;
        let root: Value = serde_json::from_str(&text).map_err(|_| {
            format!(
                "{basename} is not valid JSON. Request your TikTok data in JSON format (not TXT) and upload user_data_tiktok.json."
            )
        })?;

        let section = locate_likes_and_favorites_section(&root).ok_or_else(|| {
            format!(
                "{basename} does not look like a TikTok data export (missing 'Likes and Favorites' or 'Favorite Videos')."
            )
        })?;

        // 1. Parse Favorite Videos only (explicitly ignoring Like List, Favorite Sounds, and Favorite Hashtags).
        if let Some(video_entries) = extract_favorite_videos_array(section) {
            for (index, entry) in video_entries.iter().enumerate() {
                let Some(obj) = entry.as_object() else {
                    continue;
                };
                let raw_link = obj
                    .get("Link")
                    .or_else(|| obj.get("link"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());

                let Some(raw_link) = raw_link else {
                    discrepancies.push(json!({
                        "file": basename,
                        "index": index,
                        "reason": "missing_video_link",
                    }));
                    continue;
                };

                let Some((video_id, owner_username)) = parse_tiktok_video_url(raw_link) else {
                    discrepancies.push(json!({
                        "file": basename,
                        "index": index,
                        "link": raw_link,
                        "reason": "unsupported_video_url",
                    }));
                    continue;
                };

                let raw_date = obj
                    .get("Date")
                    .or_else(|| obj.get("date"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let saved_at = raw_date.and_then(parse_tiktok_timestamp);

                let identity_key = format!("tiktok:{video_id}");
                let canonical_url = tiktok_video_url(&video_id, owner_username.as_deref());
                let owner_url = owner_username
                    .as_deref()
                    .map(|u| format!("https://www.tiktok.com/@{u}"));

                if let Some(existing) = items_by_id.get_mut(&identity_key) {
                    if let (Some(existing_ts), Some(new_ts)) = (existing.saved_at, saved_at) {
                        if new_ts > existing_ts {
                            existing.saved_at = Some(new_ts);
                        }
                    } else if existing.saved_at.is_none() {
                        existing.saved_at = saved_at;
                    }
                    if existing.owner_username.is_none() && owner_username.is_some() {
                        existing.owner_username = owner_username;
                        existing.owner_url = owner_url;
                        existing.canonical_url = canonical_url.clone();
                        existing.url = canonical_url;
                    }
                    continue;
                }

                item_order.push(identity_key.clone());
                items_by_id.insert(
                    identity_key.clone(),
                    TikTokSavedItem {
                        identity_key,
                        external_id: video_id.clone(),
                        url: canonical_url.clone(),
                        canonical_url,
                        title: None,
                        caption: None,
                        hashtags: Vec::new(),
                        owner_name: None,
                        owner_username,
                        owner_url,
                        saved_at,
                        raw_data: json!({
                            "video_id": video_id,
                            "source": "favorite_videos",
                            "source_link": raw_link,
                            "raw_date": raw_date,
                            "is_video": true,
                            "media": [],
                        }),
                    },
                );
            }
        }

        // 2. Parse Favorite Collection names (empty collections ready for immediate organization).
        if let Some(collection_entries) = extract_favorite_collections_array(section) {
            for entry in collection_entries {
                let Some(obj) = entry.as_object() else {
                    continue;
                };
                let raw_name = obj
                    .get("FavoriteCollection")
                    .or_else(|| obj.get("favoriteCollection"))
                    .or_else(|| obj.get("Name"))
                    .or_else(|| obj.get("name"))
                    .and_then(Value::as_str)
                    .map(normalize_collection_name)
                    .filter(|name| !name.is_empty());

                let Some(name) = raw_name else {
                    continue;
                };

                let raw_date = obj
                    .get("Date")
                    .or_else(|| obj.get("date"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let updated_at_source = raw_date.and_then(parse_tiktok_timestamp);

                let lower = name.to_lowercase();
                if let Some(&existing_idx) = collections_by_lower.get(&lower) {
                    if collections[existing_idx].updated_at_source.is_none() {
                        collections[existing_idx].updated_at_source = updated_at_source;
                    }
                    continue;
                }

                let idx = collections.len();
                collections_by_lower.insert(lower, idx);
                collections.push(TikTokCollection {
                    source_name: name.clone(),
                    name,
                    updated_at_source,
                    raw_data: json!({
                        "source": "favorite_collection",
                        "raw_date": raw_date,
                    }),
                });
            }
        }
    }

    if items_by_id.is_empty() && collections.is_empty() {
        return Err(
            "No TikTok Favorite Videos or Favorite Collections were found in this export."
                .to_owned(),
        );
    }

    let items: Vec<TikTokSavedItem> = item_order
        .into_iter()
        .filter_map(|key| items_by_id.remove(&key))
        .collect();

    Ok(TikTokImport {
        items,
        collections,
        discrepancies,
    })
}

fn is_valid_tiktok_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_digit())
}

fn extract_basename(filename: &str) -> String {
    filename
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("user_data_tiktok.json")
        .to_owned()
}

fn decode_utf8_json(bytes: &[u8]) -> Result<String, String> {
    let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    String::from_utf8(slice.to_vec()).map_err(|err| err.to_string())
}

fn locate_likes_and_favorites_section(root: &Value) -> Option<&serde_json::Map<String, Value>> {
    let root_obj = root.as_object()?;
    if let Some(section) = root_obj
        .get("Likes and Favorites")
        .and_then(Value::as_object)
    {
        return Some(section);
    }
    if let Some(section) = root_obj.get("Activity").and_then(Value::as_object)
        && has_known_tiktok_favorite_key(section)
    {
        return Some(section);
    }
    if has_known_tiktok_favorite_key(root_obj) {
        return Some(root_obj);
    }
    None
}

fn has_known_tiktok_favorite_key(map: &serde_json::Map<String, Value>) -> bool {
    map.contains_key("Favorite Videos")
        || map.contains_key("Favorite Collection")
        || map.contains_key("Like List")
        || map.contains_key("Favorite Sounds")
        || map.contains_key("Favorite Hashtags")
}

fn extract_favorite_videos_array(section: &serde_json::Map<String, Value>) -> Option<&Vec<Value>> {
    let fav_videos = section.get("Favorite Videos")?.as_object()?;
    fav_videos
        .get("FavoriteVideoList")
        .or_else(|| fav_videos.get("VideoList"))
        .and_then(Value::as_array)
}

fn extract_favorite_collections_array(
    section: &serde_json::Map<String, Value>,
) -> Option<&Vec<Value>> {
    let fav_collections = section.get("Favorite Collection")?.as_object()?;
    fav_collections
        .get("FavoriteCollectionList")
        .and_then(Value::as_array)
}

fn parse_tiktok_timestamp(raw: &str) -> Option<DateTime<Utc>> {
    if let Ok(naive) = NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S") {
        return Some(naive.and_utc());
    }
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

fn normalize_collection_name(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_favorites_and_empty_collections_while_skipping_likes_sounds_and_hashtags() {
        let payload = br#"{
          "Likes and Favorites": {
            "Collection": {},
            "Favorite Collection": {
              "FavoriteCollectionList": [
                { "Date": "2026-03-12 19:12:12", "FavoriteCollection": "WOMENJIMTIPS" },
                { "Date": "2026-01-23 18:00:08", "FavoriteCollection": "TECHDEVSTARTUPS" },
                { "Date": "2026-01-24 18:00:08", "FavoriteCollection": "techdevstartups" }
              ]
            },
            "Favorite Effects": { "FavoriteEffectsList": null },
            "Favorite Hashtags": {
              "FavoriteHashtagList": [
                { "Date": "2023-01-27 02:04:44", "Link": "https://m.tiktok.com/h5/share/tag/79339070.html" }
              ]
            },
            "Favorite Sounds": {
              "FavoriteSoundList": [
                { "Date": "2026-12-19 20:06:16", "Link": "https://m.tiktok.com/h5/share/music/7695559841083427592.html" }
              ]
            },
            "Favorite Videos": {
              "App": 1,
              "FavoriteVideoList": [
                { "Date": "2026-12-20 00:59:23", "Link": "https://www.tiktokv.com/share/video/7709277667589164310/" },
                { "Date": "2021-01-09 03:00:30", "Link": "https://www.tiktokv.com/share/video/6899506427048529153/" }
              ]
            },
            "Like List": {
              "App": 1,
              "ItemFavoriteList": [
                { "date": "2026-12-20 01:06:31", "link": "https://www.tiktokv.com/share/video/7721140134535646497/" }
              ]
            }
          }
        }"#;

        let parsed = parse(vec![TikTokUploadedFile {
            filename: "user_data_tiktok.json".to_owned(),
            bytes: payload.to_vec(),
        }])
        .expect("should parse TikTok JSON export");

        assert_eq!(parsed.items.len(), 2);
        assert_eq!(parsed.items[0].identity_key, "tiktok:7709277667589164310");
        assert_eq!(parsed.items[0].external_id, "7709277667589164310");
        assert_eq!(
            parsed.items[0].canonical_url,
            "https://www.tiktok.com/video/7709277667589164310"
        );
        assert!(parsed.items[0].saved_at.is_some());

        // Likes, sounds, and hashtags must NOT be imported.
        assert!(
            parsed
                .items
                .iter()
                .all(|item| item.external_id != "7721140134535646497")
        );

        // Empty collections are deduplicated case-insensitively.
        assert_eq!(parsed.collections.len(), 2);
        assert_eq!(parsed.collections[0].name, "WOMENJIMTIPS");
        assert_eq!(parsed.collections[1].name, "TECHDEVSTARTUPS");
        assert!(parsed.discrepancies.is_empty());
    }

    #[test]
    fn parses_legacy_activity_root_and_extracts_hashtags() {
        let payload = br#"{
          "Activity": {
            "Favorite Videos": {
              "FavoriteVideoList": [
                { "Date": "2025-05-01 12:00:00", "Link": "https://www.tiktok.com/@builder/video/7321987654321098765?is_from_webapp=1" }
              ]
            }
          }
        }"#;

        let parsed = parse(vec![TikTokUploadedFile {
            filename: "user_data_tiktok.json".to_owned(),
            bytes: payload.to_vec(),
        }])
        .expect("should parse legacy Activity TikTok export");

        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.items[0].owner_username.as_deref(), Some("builder"));
        assert_eq!(
            parsed.items[0].canonical_url,
            "https://www.tiktok.com/@builder/video/7321987654321098765"
        );
        assert_eq!(
            extract_hashtags("Rust tip #rustlang #Coding_101! #rustlang"),
            vec!["rustlang", "Coding_101"]
        );
    }

    #[test]
    fn rejects_non_tiktok_json() {
        let err = parse(vec![TikTokUploadedFile {
            filename: "random.json".to_owned(),
            bytes: br#"{"hello":"world"}"#.to_vec(),
        }])
        .expect_err("should reject unrelated JSON");
        assert!(err.contains("TikTok data export"));
    }
}
