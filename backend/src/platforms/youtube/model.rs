//! Parsing and normalization for Google Takeout YouTube playlist CSV exports.
//!
//! Google Takeout exports playlists under `Takeout/YouTube and YouTube Music/playlists/`:
//! - `playlists.csv`: playlist metadata (`Playlist ID`, `Playlist Title (Original)`, timestamps,
//!   visibility, ordering)
//! - `<Playlist Title>-videos.csv`: per-playlist videos (`Video ID`, `Playlist Video Creation Timestamp`)

use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

/// A single uploaded CSV file from a Google Takeout YouTube playlists export.
#[derive(Debug, Clone)]
pub struct UploadedCsvFile {
    pub filename: String,
    pub bytes: Vec<u8>,
}

/// Normalized YouTube video ready for persistence in `saved_items`.
#[derive(Debug, Clone)]
pub struct YouTubeSavedItem {
    pub identity_key: String,
    pub external_id: String,
    pub url: String,
    pub canonical_url: String,
    pub title: Option<String>,
    pub owner_name: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
    pub raw_data: Value,
}

/// Normalized YouTube playlist ready for persistence in `collections`.
#[derive(Debug, Clone)]
pub struct YouTubePlaylist {
    pub name: String,
    pub source_name: String,
    pub collection_type: Option<String>,
    pub privacy: Option<String>,
    pub updated_at_source: Option<DateTime<Utc>>,
    pub raw_data: Value,
    pub item_keys: Vec<String>,
}

/// Parsed output from a YouTube Takeout playlist import.
#[derive(Debug, Clone)]
pub struct YouTubeImport {
    pub items: Vec<YouTubeSavedItem>,
    pub collections: Vec<YouTubePlaylist>,
    pub discrepancies: Vec<Value>,
}

#[derive(Debug, Clone)]
struct PlaylistMetadata {
    playlist_id: Option<String>,
    title: String,
    language: Option<String>,
    created_at: Option<DateTime<Utc>>,
    updated_at: Option<DateTime<Utc>>,
    video_order: Option<String>,
    visibility: Option<String>,
    add_new_to_top: Option<String>,
    raw_row: Value,
}

struct ParsedVideoRow {
    video_id: String,
    added_at: Option<DateTime<Utc>>,
    raw_timestamp: Option<String>,
}

/// Parses one or more uploaded Google Takeout YouTube CSV files (`playlists.csv` and/or
/// `*-videos.csv` files) into deduplicated videos, playlists, and non-fatal discrepancies.
pub fn parse(files: Vec<UploadedCsvFile>) -> Result<YouTubeImport, String> {
    if files.is_empty() {
        return Err("Upload at least one YouTube playlist CSV file.".to_owned());
    }

    let mut playlist_meta_rows: Vec<PlaylistMetadata> = Vec::new();
    let mut video_files: Vec<(String, Vec<ParsedVideoRow>)> = Vec::new();
    let mut discrepancies: Vec<Value> = Vec::new();

    for file in files {
        let basename = extract_basename(&file.filename);
        let text = decode_utf8_csv(&file.bytes)
            .map_err(|err| format!("{basename} is not valid UTF-8 CSV: {err}"))?;
        let rows = parse_csv(&text)
            .map_err(|err| format!("Could not parse CSV {basename}: {err}"))?;

        if rows.is_empty() {
            continue;
        }

        let headers: Vec<String> = rows[0]
            .iter()
            .map(|h| h.trim().to_ascii_lowercase())
            .collect();

        if is_playlists_index_csv(&basename, &headers) {
            let parsed_meta = parse_playlists_index(&headers, &rows[1..])?;
            playlist_meta_rows.extend(parsed_meta);
        } else if is_playlist_videos_csv(&headers) {
            let videos = parse_playlist_videos(&headers, &rows[1..], &basename, &mut discrepancies)?;
            video_files.push((basename, videos));
        } else {
            return Err(format!(
                "{basename} does not look like a Google Takeout YouTube playlist CSV (expected 'Video ID' or 'Playlist ID' header)."
            ));
        }
    }

    if video_files.is_empty() {
        return Err(
            "No playlist video CSV files found. Upload one or more '*-videos.csv' files (such as 'Watch later-videos.csv') alongside optional 'playlists.csv'."
                .to_owned(),
        );
    }

    // Build lookup indexes from `playlists.csv` so filenames like `Angular JS-videos.csv` or
    // OS-sanitized variants (`My_Playlist-videos.csv`) resolve cleanly to their exact metadata.
    let mut meta_by_exact_lower: HashMap<String, usize> = HashMap::new();
    let mut meta_by_sanitized: HashMap<String, usize> = HashMap::new();
    for (idx, meta) in playlist_meta_rows.iter().enumerate() {
        meta_by_exact_lower
            .entry(meta.title.to_ascii_lowercase())
            .or_insert(idx);
        meta_by_sanitized
            .entry(sanitize_match_key(&meta.title))
            .or_insert(idx);
    }

    let mut matched_meta_indices: HashSet<usize> = HashSet::new();
    let mut items_by_id: HashMap<String, YouTubeSavedItem> = HashMap::new();
    let mut item_order: Vec<String> = Vec::new();
    let mut collections_by_lower: HashMap<String, usize> = HashMap::new();
    let mut collections: Vec<YouTubePlaylist> = Vec::new();

    for (filename, video_rows) in video_files {
        let derived_title = derive_playlist_title_from_filename(&filename);
        let matched_meta = meta_by_exact_lower
            .get(&derived_title.to_ascii_lowercase())
            .copied()
            .or_else(|| meta_by_sanitized.get(&sanitize_match_key(&derived_title)).copied());

        let (playlist_name, source_name, privacy, updated_at_source, collection_raw) =
            if let Some(meta_idx) = matched_meta {
                matched_meta_indices.insert(meta_idx);
                let meta = &playlist_meta_rows[meta_idx];
                (
                    meta.title.clone(),
                    meta.title.clone(),
                    meta.visibility.clone(),
                    meta.updated_at.or(meta.created_at),
                    json!({
                        "playlist_id": meta.playlist_id,
                        "title": meta.title,
                        "language": meta.language,
                        "created_at": meta.created_at,
                        "updated_at": meta.updated_at,
                        "video_order": meta.video_order,
                        "visibility": meta.visibility,
                        "add_new_to_top": meta.add_new_to_top,
                        "source_file": filename,
                        "csv_row": meta.raw_row,
                    }),
                )
            } else {
                (
                    derived_title.clone(),
                    derived_title.clone(),
                    None,
                    video_rows.iter().filter_map(|v| v.added_at).max(),
                    json!({
                        "title": derived_title,
                        "source_file": filename,
                    }),
                )
            };

        let mut playlist_item_keys: Vec<String> = Vec::new();
        let mut seen_in_playlist: HashSet<String> = HashSet::new();

        for row in video_rows {
            let video_id = row.video_id;
            if seen_in_playlist.insert(video_id.clone()) {
                playlist_item_keys.push(video_id.clone());
            }

            if let Some(existing) = items_by_id.get_mut(&video_id) {
                // Keep the most recent save timestamp when a video belongs to multiple playlists.
                if let Some(candidate_ts) = row.added_at {
                    let should_replace = existing
                        .saved_at
                        .is_none_or(|current_ts| candidate_ts > current_ts);
                    if should_replace {
                        existing.saved_at = Some(candidate_ts);
                    }
                }
                if let Some(playlists_arr) = existing
                    .raw_data
                    .as_object_mut()
                    .and_then(|obj| obj.get_mut("playlists"))
                    .and_then(Value::as_array_mut)
                {
                    playlists_arr.push(json!({
                        "name": playlist_name,
                        "added_at": row.raw_timestamp,
                    }));
                }
            } else {
                let watch_url = youtube_watch_url(&video_id);
                let thumbnail_url = youtube_thumbnail_url(&video_id);
                let item = YouTubeSavedItem {
                    identity_key: video_id.clone(),
                    external_id: video_id.clone(),
                    url: watch_url.clone(),
                    canonical_url: watch_url,
                    title: None,
                    owner_name: None,
                    owner_url: None,
                    saved_at: row.added_at,
                    raw_data: json!({
                        "video_id": video_id,
                        "embed_url": youtube_embed_url(&video_id),
                        "media": [{
                            "media_key": video_id,
                            "type": "video",
                            "url": null,
                            "preview_image_url": thumbnail_url,
                            "alt_text": null
                        }],
                        "playlists": [{
                            "name": playlist_name,
                            "added_at": row.raw_timestamp,
                        }]
                    }),
                };
                item_order.push(video_id.clone());
                items_by_id.insert(video_id, item);
            }
        }

        let lower_name = playlist_name.to_ascii_lowercase();
        if let Some(&existing_idx) = collections_by_lower.get(&lower_name) {
            collections[existing_idx]
                .item_keys
                .extend(playlist_item_keys);
        } else {
            let idx = collections.len();
            collections_by_lower.insert(lower_name, idx);
            collections.push(YouTubePlaylist {
                name: playlist_name,
                source_name,
                collection_type: Some("playlist".to_owned()),
                privacy,
                updated_at_source,
                raw_data: collection_raw,
                item_keys: playlist_item_keys,
            });
        }
    }

    // Record any playlists declared in `playlists.csv` whose video CSV wasn't uploaded.
    for (idx, meta) in playlist_meta_rows.iter().enumerate() {
        if !matched_meta_indices.contains(&idx) {
            discrepancies.push(json!({
                "collection": meta.title,
                "url": meta
                    .playlist_id
                    .as_deref()
                    .map(|id| format!("https://www.youtube.com/playlist?list={id}"))
                    .unwrap_or_default(),
                "reason": "Listed in playlists.csv without a matching videos CSV upload.",
            }));
        }
    }

    if item_order.is_empty() {
        return Err("No valid YouTube video IDs were found in the uploaded CSV files.".to_owned());
    }

    let items = item_order
        .into_iter()
        .filter_map(|key| items_by_id.remove(&key))
        .collect();

    Ok(YouTubeImport {
        items,
        collections,
        discrepancies,
    })
}

pub fn youtube_watch_url(video_id: &str) -> String {
    format!("https://www.youtube.com/watch?v={video_id}")
}

pub fn youtube_embed_url(video_id: &str) -> String {
    format!("https://www.youtube-nocookie.com/embed/{video_id}")
}

pub fn youtube_thumbnail_url(video_id: &str) -> String {
    format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg")
}

fn decode_utf8_csv(bytes: &[u8]) -> Result<&str, std::str::Utf8Error> {
    let text = std::str::from_utf8(bytes)?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(text))
}

fn extract_basename(path: &str) -> String {
    path.rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .trim()
        .to_owned()
}

fn is_playlists_index_csv(basename: &str, headers: &[String]) -> bool {
    basename.eq_ignore_ascii_case("playlists.csv")
        || headers.iter().any(|h| h == "playlist id")
}

fn is_playlist_videos_csv(headers: &[String]) -> bool {
    headers
        .iter()
        .any(|h| h == "video id" || h == "video_id" || h == "videoid")
}

fn find_header(headers: &[String], candidates: &[&str]) -> Option<usize> {
    for candidate in candidates {
        if let Some(pos) = headers.iter().position(|h| h == candidate) {
            return Some(pos);
        }
    }
    None
}

fn parse_playlists_index(
    headers: &[String],
    rows: &[Vec<String>],
) -> Result<Vec<PlaylistMetadata>, String> {
    let title_col = find_header(
        headers,
        &[
            "playlist title (original)",
            "playlist title",
            "title",
            "name",
        ],
    )
    .ok_or_else(|| "playlists.csv is missing a 'Playlist Title (Original)' column.".to_owned())?;

    let id_col = find_header(headers, &["playlist id", "id"]);
    let lang_col = find_header(headers, &["playlist title (original) language", "language"]);
    let created_col = find_header(headers, &["playlist create timestamp", "time created"]);
    let updated_col = find_header(headers, &["playlist update timestamp", "time updated"]);
    let order_col = find_header(headers, &["playlist video order", "order"]);
    let visibility_col = find_header(headers, &["playlist visibility", "visibility"]);
    let top_col = find_header(headers, &["add new videos to top"]);

    let mut result = Vec::new();
    for row in rows {
        if row.iter().all(|cell| cell.trim().is_empty()) {
            continue;
        }
        let title = cell_trimmed(row, title_col).unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        let raw_map: serde_json::Map<String, Value> = headers
            .iter()
            .enumerate()
            .filter_map(|(i, header)| {
                let value = row.get(i).map(|s| s.trim()).unwrap_or("");
                if value.is_empty() {
                    None
                } else {
                    Some((header.clone(), Value::String(value.to_owned())))
                }
            })
            .collect();

        result.push(PlaylistMetadata {
            playlist_id: id_col.and_then(|c| cell_trimmed(row, c)),
            title,
            language: lang_col.and_then(|c| cell_trimmed(row, c)),
            created_at: created_col
                .and_then(|c| cell_trimmed(row, c))
                .and_then(|raw| parse_timestamp(&raw)),
            updated_at: updated_col
                .and_then(|c| cell_trimmed(row, c))
                .and_then(|raw| parse_timestamp(&raw)),
            video_order: order_col.and_then(|c| cell_trimmed(row, c)),
            visibility: visibility_col.and_then(|c| cell_trimmed(row, c)),
            add_new_to_top: top_col.and_then(|c| cell_trimmed(row, c)),
            raw_row: Value::Object(raw_map),
        });
    }

    Ok(result)
}

fn parse_playlist_videos(
    headers: &[String],
    rows: &[Vec<String>],
    filename: &str,
    discrepancies: &mut Vec<Value>,
) -> Result<Vec<ParsedVideoRow>, String> {
    let video_col = find_header(headers, &["video id", "video_id", "videoid"])
        .ok_or_else(|| format!("{filename} is missing a 'Video ID' column."))?;
    let ts_col = find_header(
        headers,
        &[
            "playlist video creation timestamp",
            "time added",
            "timestamp",
            "created at",
        ],
    );

    let mut videos = Vec::new();
    for row in rows {
        if row.iter().all(|cell| cell.trim().is_empty()) {
            continue;
        }
        let Some(raw_id) = cell_trimmed(row, video_col) else {
            continue;
        };
        if !is_valid_youtube_video_id(&raw_id) {
            discrepancies.push(json!({
                "collection": derive_playlist_title_from_filename(filename),
                "url": raw_id,
                "reason": "Skipped row with an unrecognized YouTube video ID.",
            }));
            continue;
        }
        let raw_timestamp = ts_col.and_then(|c| cell_trimmed(row, c));
        let added_at = raw_timestamp.as_deref().and_then(parse_timestamp);
        videos.push(ParsedVideoRow {
            video_id: raw_id,
            added_at,
            raw_timestamp,
        });
    }

    Ok(videos)
}

fn cell_trimmed(row: &[String], index: usize) -> Option<String> {
    row.get(index)
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn parse_timestamp(raw: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(raw.trim())
        .map(|dt| dt.with_timezone(&Utc))
        .ok()
}

/// Validates a YouTube video ID (standard 11-char URL-safe base64, accepting 6–32 safe chars
/// so non-standard or future ID lengths remain supported while rejecting URLs/garbage).
fn is_valid_youtube_video_id(value: &str) -> bool {
    let len = value.len();
    (6..=32).contains(&len)
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Extracts a human-readable playlist title from a Takeout filename such as
/// `Watch later-videos.csv` -> `Watch later` or `DEVSTUFF-videos.csv` -> `DEVSTUFF`.
pub fn derive_playlist_title_from_filename(filename: &str) -> String {
    let base = extract_basename(filename);
    let without_ext = strip_ascii_suffix_ignore_case(&base, ".csv").unwrap_or(&base);
    let without_videos = strip_ascii_suffix_ignore_case(without_ext, "-videos")
        .or_else(|| strip_ascii_suffix_ignore_case(without_ext, "_videos"))
        .unwrap_or(without_ext);
    let cleaned = without_videos.trim();
    if cleaned.is_empty() {
        "Playlist".to_owned()
    } else {
        cleaned.to_owned()
    }
}

fn strip_ascii_suffix_ignore_case<'a>(value: &'a str, suffix: &str) -> Option<&'a str> {
    if value.len() < suffix.len() {
        return None;
    }
    let split = value.len() - suffix.len();
    if !value.is_char_boundary(split) {
        return None;
    }
    value[split..]
        .eq_ignore_ascii_case(suffix)
        .then_some(&value[..split])
}

fn sanitize_match_key(title: &str) -> String {
    title
        .chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Minimal RFC 4180 CSV parser supporting quoted fields, doubled quotes (`""`), and CRLF/LF.
fn parse_csv(input: &str) -> Result<Vec<Vec<String>>, String> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut current_field = String::new();
    let mut in_quotes = false;
    let mut chars = input.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            match ch {
                '"' => {
                    if chars.peek() == Some(&'"') {
                        chars.next();
                        current_field.push('"');
                    } else {
                        in_quotes = false;
                    }
                }
                other => current_field.push(other),
            }
            continue;
        }

        match ch {
            '"' if current_field.is_empty() => {
                in_quotes = true;
            }
            ',' => {
                current_row.push(std::mem::take(&mut current_field));
            }
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                current_row.push(std::mem::take(&mut current_field));
                if current_row.iter().any(|c| !c.trim().is_empty()) {
                    rows.push(std::mem::take(&mut current_row));
                } else {
                    current_row.clear();
                }
            }
            '\n' => {
                current_row.push(std::mem::take(&mut current_field));
                if current_row.iter().any(|c| !c.trim().is_empty()) {
                    rows.push(std::mem::take(&mut current_row));
                } else {
                    current_row.clear();
                }
            }
            other => current_field.push(other),
        }
    }

    if in_quotes {
        return Err("unterminated quoted field".to_owned());
    }

    if !current_field.is_empty() || !current_row.is_empty() {
        current_row.push(current_field);
        if current_row.iter().any(|c| !c.trim().is_empty()) {
            rows.push(current_row);
        }
    }

    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_google_takeout_playlists_and_deduplicates_videos() {
        let playlists_csv = concat!(
            "\u{feff}Playlist ID,Add new videos to top,Playlist Title (Original),Playlist Title (Original) Language,Playlist Create Timestamp,Playlist Update Timestamp,Playlist Video Order,Playlist Visibility\n",
            "PL1,False,DEVSTUFF,,2026-03-14T14:41:27+00:00,2026-03-14T14:41:27+00:00,Manual,Private\n",
            "PL2,True,\"Watch later\",en_US,2022-11-16T15:08:49+00:00,2026-11-13T04:36:19+00:00,Manual,Private\n",
            "PL3,False,Missing Playlist,,2023-01-01T00:00:00+00:00,2023-01-01T00:00:00+00:00,Manual,Private\n\n\n"
        );
        let devstuff_csv = concat!(
            "Video ID,Playlist Video Creation Timestamp\n",
            "Xn-gtHDsaPY,2026-03-14T14:41:27+00:00\n",
            "psLc-46GqY0,2026-05-01T10:00:00+00:00\n\n"
        );
        let watch_later_csv = concat!(
            "Video ID,Playlist Video Creation Timestamp\n",
            "psLc-46GqY0,2026-11-13T04:36:19+00:00\n",
            "axF1Yp0tcn8,2026-10-05T19:49:23+00:00\n\n"
        );

        let parsed = parse(vec![
            UploadedCsvFile {
                filename: "playlists.csv".to_owned(),
                bytes: playlists_csv.as_bytes().to_vec(),
            },
            UploadedCsvFile {
                filename: "DEVSTUFF-videos.csv".to_owned(),
                bytes: devstuff_csv.as_bytes().to_vec(),
            },
            UploadedCsvFile {
                filename: "Watch later-videos.csv".to_owned(),
                bytes: watch_later_csv.as_bytes().to_vec(),
            },
        ])
        .expect("parse YouTube Takeout export");

        // 3 unique videos across 2 uploaded playlists (psLc-46GqY0 deduplicated with newest timestamp).
        assert_eq!(parsed.items.len(), 3);
        assert_eq!(parsed.collections.len(), 2);
        assert_eq!(parsed.discrepancies.len(), 1);
        assert_eq!(parsed.discrepancies[0]["collection"], "Missing Playlist");

        let shared = parsed
            .items
            .iter()
            .find(|item| item.external_id == "psLc-46GqY0")
            .expect("shared video");
        assert_eq!(
            shared.canonical_url,
            "https://www.youtube.com/watch?v=psLc-46GqY0"
        );
        assert_eq!(
            shared.saved_at.map(|d| d.to_rfc3339()),
            Some("2026-11-13T04:36:19+00:00".to_owned())
        );
        assert_eq!(
            shared.raw_data["media"][0]["preview_image_url"],
            "https://i.ytimg.com/vi/psLc-46GqY0/hqdefault.jpg"
        );

        let watch_later = parsed
            .collections
            .iter()
            .find(|c| c.name == "Watch later")
            .expect("Watch later playlist");
        assert_eq!(watch_later.privacy.as_deref(), Some("Private"));
        assert_eq!(watch_later.item_keys.len(), 2);
    }

    #[test]
    fn supports_standalone_playlist_csv_without_playlists_index() {
        let csv = "Video ID,Playlist Video Creation Timestamp\n9b9pLgaSQuI,2023-03-28T21:32:09+00:00\n";
        let parsed = parse(vec![UploadedCsvFile {
            filename: "Angular JS-videos.csv".to_owned(),
            bytes: csv.as_bytes().to_vec(),
        }])
        .expect("standalone video CSV parses");

        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.collections.len(), 1);
        assert_eq!(parsed.collections[0].name, "Angular JS");
        assert!(parsed.discrepancies.is_empty());
    }

    #[test]
    fn rejects_non_youtube_csv_headers() {
        let err = parse(vec![UploadedCsvFile {
            filename: "random.csv".to_owned(),
            bytes: b"name,email\nalice,a@example.com\n".to_vec(),
        }])
        .expect_err("non-YouTube CSV must fail");
        assert!(err.contains("Video ID"));
    }
}
