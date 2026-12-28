//! HTTP client, playlist URL/ID parser, and response normalizers for YouTube Data API v3.

use super::model::youtube_thumbnail_url;
use crate::config::YouTubeApiConfig;
use chrono::{DateTime, Utc};
use reqwest::{Client, StatusCode};
use serde::Deserialize;
use std::{collections::HashSet, fmt, time::Duration};
use url::Url;

const HTTP_TIMEOUT: Duration = Duration::from_secs(20);
const PLAYLIST_ITEMS_PAGE_SIZE: &str = "50";
const MIN_PLAYLIST_ID_LEN: usize = 8;
const MAX_PLAYLIST_ID_LEN: usize = 128;
const MAX_DESCRIPTION_EXCERPT_CHARS: usize = 600;
const MAX_HASHTAGS: usize = 15;
const MAX_HASHTAG_CHARS: usize = 64;

/// Default upper bound on `/playlistItems` pages fetched per sync (40 * 50 = 2,000 videos).
pub const DEFAULT_MAX_PLAYLIST_PAGES: usize = 40;

const ALLOWED_YOUTUBE_HOSTS: &[&str] = &[
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "www.youtu.be",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
];

/// Structured errors returned when validating playlist inputs or querying YouTube Data API v3.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum YouTubeApiError {
    /// User supplied an empty string, unsupported domain, or malformed playlist ID.
    InvalidPlaylistInput(String),
    /// User supplied YouTube's private system playlists (`WL` Watch Later or `LL` Liked videos),
    /// which the YouTube Data API v3 intentionally blocks from external access.
    PrivateSystemPlaylist(String),
    /// Playlist does not exist, was deleted, or is marked Private on YouTube.
    PlaylistNotAccessible(String),
    /// Server API key reached its daily YouTube Data API v3 quota or rate limit.
    QuotaExceeded(String),
    /// Server API key was rejected or restricted by Google Cloud.
    Unauthorized(String),
    /// Unexpected non-success HTTP status or malformed response payload from YouTube.
    Upstream { status: u16, message: String },
    /// Transport/timeout error communicating with YouTube Data API v3.
    Network(String),
}

impl fmt::Display for YouTubeApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidPlaylistInput(msg)
            | Self::PrivateSystemPlaylist(msg)
            | Self::PlaylistNotAccessible(msg) => f.write_str(msg),
            Self::QuotaExceeded(msg) => write!(f, "YouTube API quota exceeded: {msg}"),
            Self::Unauthorized(msg) => write!(f, "YouTube API key rejected: {msg}"),
            Self::Upstream { status, message } => {
                write!(f, "YouTube Data API returned HTTP {status}: {message}")
            }
            Self::Network(msg) => write!(f, "Could not reach YouTube Data API: {msg}"),
        }
    }
}

impl std::error::Error for YouTubeApiError {}

/// Playlist metadata fetched from `GET /playlists`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct YouTubePlaylistMetadata {
    pub playlist_id: String,
    pub title: String,
    pub description: Option<String>,
    pub channel_title: Option<String>,
    pub channel_id: Option<String>,
    pub privacy_status: Option<String>,
    pub thumbnail_url: Option<String>,
    pub item_count: Option<i32>,
    pub published_at: Option<DateTime<Utc>>,
}

/// Normalized playlist video entry fetched from `GET /playlistItems`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct YouTubeApiPlaylistItem {
    pub video_id: String,
    pub title: Option<String>,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_channel_id: Option<String>,
    pub owner_url: Option<String>,
    pub thumbnail_url: String,
    pub saved_at: Option<DateTime<Utc>>,
    pub position: Option<i64>,
    pub video_published_at: Option<DateTime<Utc>>,
}

/// Thin, testable HTTP client for YouTube Data API v3 public/unlisted playlist syncing.
#[derive(Clone)]
pub struct YouTubeDataApiClient {
    http: Client,
    config: YouTubeApiConfig,
}

impl YouTubeDataApiClient {
    /// Creates a YouTube Data API v3 client with a 20-second request timeout.
    pub fn new(mut config: YouTubeApiConfig) -> Result<Self, reqwest::Error> {
        config.api_base_url = config.api_base_url.trim_end_matches('/').to_owned();
        let http = Client::builder()
            .timeout(HTTP_TIMEOUT)
            .user_agent("SavesCentral/1.0")
            .build()?;
        Ok(Self { http, config })
    }

    #[cfg(test)]
    /// Creates a client pointing at a local mock HTTP server for deterministic tests.
    pub fn with_base_url(mut config: YouTubeApiConfig, api_base_url: String) -> Self {
        config.api_base_url = api_base_url.trim_end_matches('/').to_owned();
        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()
            .expect("build test reqwest client");
        Self { http, config }
    }

    /// Returns the loaded YouTube Data API configuration.
    pub fn config(&self) -> &YouTubeApiConfig {
        &self.config
    }

    /// Parses and validates a YouTube playlist URL or bare playlist ID.
    ///
    /// Supports full URLs (`youtube.com/playlist?list=...`, `youtube.com/watch?v=...&list=...`,
    /// `youtu.be/...?list=...`, `music.youtube.com/playlist?list=...`, `m.youtube.com/...`) as well
    /// as bare playlist IDs (`PL...`, `UU...`, `FL...`, `OLAK5uy_...`).
    ///
    /// Explicitly rejects YouTube's private system lists (`WL` Watch Later and `LL` Liked videos)
    /// with actionable guidance because YouTube Data API v3 blocks access to them.
    pub fn parse_playlist_id(input: &str) -> Result<String, YouTubeApiError> {
        let trimmed = input.trim();
        if trimmed.is_empty() {
            return Err(YouTubeApiError::InvalidPlaylistInput(
                "Enter a YouTube playlist URL or playlist ID.".to_owned(),
            ));
        }

        let candidate = if looks_like_url(trimmed) {
            extract_playlist_id_from_url(trimmed)?
        } else {
            trimmed.to_owned()
        };

        if candidate.eq_ignore_ascii_case("WL") {
            return Err(YouTubeApiError::PrivateSystemPlaylist(
                "YouTube's Data API blocks access to your private Watch Later (WL) list. Copy those videos into a public or unlisted playlist to sync automatically, or use the Google Takeout CSV option below."
                    .to_owned(),
            ));
        }
        if candidate.eq_ignore_ascii_case("LL") {
            return Err(YouTubeApiError::PrivateSystemPlaylist(
                "YouTube's Data API blocks access to your Liked videos (LL) list. Copy those videos into a public or unlisted playlist to sync automatically, or use the Google Takeout CSV option below."
                    .to_owned(),
            ));
        }

        if !is_valid_playlist_id(&candidate) {
            return Err(YouTubeApiError::InvalidPlaylistInput(
                "That doesn't look like a valid YouTube playlist ID or URL. Paste a playlist link like https://www.youtube.com/playlist?list=PL... or a bare playlist ID."
                    .to_owned(),
            ));
        }

        Ok(candidate)
    }

    /// Fetches playlist title, channel, privacy status, thumbnail, and item count via
    /// `GET {api_base_url}/playlists`.
    ///
    /// Returns [`YouTubeApiError::PlaylistNotAccessible`] if the playlist is missing or private.
    pub async fn fetch_playlist_metadata(
        &self,
        playlist_id: &str,
    ) -> Result<YouTubePlaylistMetadata, YouTubeApiError> {
        let url = format!("{}/playlists", self.config.api_base_url);
        let response = self
            .http
            .get(&url)
            .query(&[
                ("part", "snippet,status,contentDetails"),
                ("id", playlist_id),
                ("key", self.config.api_key.as_str()),
            ])
            .send()
            .await
            .map_err(|error| YouTubeApiError::Network(error.to_string()))?;

        let payload: PlaylistsResponse = parse_youtube_json_response(response).await?;
        let Some(entry) = payload.items.into_iter().next() else {
            return Err(YouTubeApiError::PlaylistNotAccessible(
                "Playlist not found or is set to Private on YouTube. Make sure the playlist is Public or Unlisted and try again."
                    .to_owned(),
            ));
        };

        let privacy_status = entry
            .status
            .and_then(|s| clean_non_empty(s.privacy_status));

        if privacy_status
            .as_deref()
            .is_some_and(|status| status.eq_ignore_ascii_case("private"))
        {
            return Err(YouTubeApiError::PlaylistNotAccessible(
                "This YouTube playlist is set to Private. Change its visibility to Unlisted or Public to sync automatically, or import it via Google Takeout CSV."
                    .to_owned(),
            ));
        }

        let snippet = entry.snippet.unwrap_or_default();
        let title = clean_non_empty(snippet.title).unwrap_or_else(|| playlist_id.to_owned());
        let description = snippet
            .description
            .as_deref()
            .and_then(extract_description_excerpt);
        let channel_title = clean_non_empty(snippet.channel_title);
        let channel_id = clean_non_empty(snippet.channel_id);
        let thumbnail_url = snippet
            .thumbnails
            .as_ref()
            .and_then(select_best_thumbnail_url);
        let published_at = snippet
            .published_at
            .as_deref()
            .and_then(parse_rfc3339_utc);
        let item_count = entry
            .content_details
            .and_then(|details| details.item_count);

        Ok(YouTubePlaylistMetadata {
            playlist_id: clean_non_empty(entry.id).unwrap_or_else(|| playlist_id.to_owned()),
            title,
            description,
            channel_title,
            channel_id,
            privacy_status,
            thumbnail_url,
            item_count,
            published_at,
        })
    }

    /// Paginates `GET {api_base_url}/playlistItems` up to `max_pages` (50 videos per page),
    /// skipping private/deleted placeholders and extracting clean captions and `#hashtags`.
    pub async fn fetch_playlist_items(
        &self,
        playlist_id: &str,
        max_pages: usize,
    ) -> Result<Vec<YouTubeApiPlaylistItem>, YouTubeApiError> {
        if max_pages == 0 {
            return Ok(Vec::new());
        }

        let url = format!("{}/playlistItems", self.config.api_base_url);
        let mut items = Vec::new();
        let mut seen_video_ids: HashSet<String> = HashSet::new();
        let mut page_token: Option<String> = None;

        for _ in 0..max_pages {
            let mut params: Vec<(&str, &str)> = vec![
                ("part", "snippet,contentDetails"),
                ("playlistId", playlist_id),
                ("maxResults", PLAYLIST_ITEMS_PAGE_SIZE),
                ("key", self.config.api_key.as_str()),
            ];
            if let Some(token) = page_token.as_deref() {
                params.push(("pageToken", token));
            }

            let response = self
                .http
                .get(&url)
                .query(&params)
                .send()
                .await
                .map_err(|error| YouTubeApiError::Network(error.to_string()))?;

            let page: PlaylistItemsResponse = parse_youtube_json_response(response).await?;
            for raw_item in page.items {
                if let Some(normalized) = normalize_playlist_item(raw_item)
                    && seen_video_ids.insert(normalized.video_id.clone())
                {
                    items.push(normalized);
                }
            }

            page_token = clean_non_empty(page.next_page_token);
            if page_token.is_none() {
                break;
            }
        }

        Ok(items)
    }
}

/// Builds the canonical YouTube playlist URL for a playlist ID.
pub fn youtube_playlist_url(playlist_id: &str) -> String {
    format!("https://www.youtube.com/playlist?list={playlist_id}")
}

/// Builds the canonical YouTube channel URL for a channel ID.
pub fn youtube_channel_url(channel_id: &str) -> String {
    format!("https://www.youtube.com/channel/{channel_id}")
}

fn looks_like_url(input: &str) -> bool {
    input.contains("://")
        || input.contains('/')
        || input.contains('?')
        || input.contains('.')
}

fn extract_playlist_id_from_url(raw: &str) -> Result<String, YouTubeApiError> {
    let parsed = if raw.contains("://") {
        Url::parse(raw)
    } else {
        Url::parse(&format!("https://{raw}"))
    }
    .map_err(|_| {
        YouTubeApiError::InvalidPlaylistInput(
            "Could not parse that YouTube playlist URL. Check the link and try again.".to_owned(),
        )
    })?;

    match parsed.scheme() {
        "http" | "https" => {}
        scheme => {
            return Err(YouTubeApiError::InvalidPlaylistInput(format!(
                "Unsupported URL scheme '{scheme}'. Paste a YouTube https:// playlist link or bare playlist ID."
            )));
        }
    }

    let host = parsed
        .host_str()
        .map(|h| h.trim_end_matches('.').to_ascii_lowercase())
        .ok_or_else(|| {
            YouTubeApiError::InvalidPlaylistInput(
                "YouTube playlist URL must include a valid domain.".to_owned(),
            )
        })?;

    if !ALLOWED_YOUTUBE_HOSTS.contains(&host.as_str()) {
        return Err(YouTubeApiError::InvalidPlaylistInput(format!(
            "Unsupported domain '{host}'. Only YouTube playlist links (youtube.com, youtu.be, music.youtube.com) are supported."
        )));
    }

    let list_param = parsed
        .query_pairs()
        .find(|(key, _)| key.eq_ignore_ascii_case("list"))
        .map(|(_, value)| value.trim().to_owned())
        .filter(|value| !value.is_empty());

    list_param.ok_or_else(|| {
        YouTubeApiError::InvalidPlaylistInput(
            "That YouTube URL does not contain a playlist (?list=...) parameter. Open the playlist page and copy its link."
                .to_owned(),
        )
    })
}

fn is_valid_playlist_id(candidate: &str) -> bool {
    let len = candidate.len();
    (MIN_PLAYLIST_ID_LEN..=MAX_PLAYLIST_ID_LEN).contains(&len)
        && candidate
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn clean_non_empty(value: Option<String>) -> Option<String> {
    value
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn parse_rfc3339_utc(raw: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(raw.trim())
        .map(|dt| dt.with_timezone(&Utc))
        .ok()
}

/// Selects the highest-signal YouTube thumbnail URL in priority order:
/// `standard` -> `high` -> `medium` -> `default` -> `maxres`.
fn select_best_thumbnail_url(thumbs: &YouTubeThumbnails) -> Option<String> {
    [
        thumbs.standard.as_ref(),
        thumbs.high.as_ref(),
        thumbs.medium.as_ref(),
        thumbs.default.as_ref(),
        thumbs.maxres.as_ref(),
    ]
    .into_iter()
    .flatten()
    .filter_map(|thumb| clean_non_empty(thumb.url.clone()))
    .next()
}

/// Collapses excessive whitespace/blank lines from a YouTube description and trims it to at most
/// 600 Unicode scalar values on a valid character boundary.
pub fn extract_description_excerpt(raw: &str) -> Option<String> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut cleaned_lines: Vec<String> = Vec::new();

    for line in normalized.lines() {
        let collapsed: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            cleaned_lines.push(collapsed);
        }
    }

    if cleaned_lines.is_empty() {
        return None;
    }

    let joined = cleaned_lines.join("\n");
    if joined.chars().count() <= MAX_DESCRIPTION_EXCERPT_CHARS {
        return Some(joined);
    }

    let cutoff_limit = MAX_DESCRIPTION_EXCERPT_CHARS - 1;
    let byte_cutoff = joined
        .char_indices()
        .nth(cutoff_limit)
        .map(|(idx, _)| idx)
        .unwrap_or(joined.len());
    let prefix = &joined[..byte_cutoff];

    // Prefer trimming at a word boundary when near the limit so excerpts read naturally.
    let preferred = match prefix.rfind(|ch: char| ch.is_whitespace()) {
        Some(ws_idx) if ws_idx >= (byte_cutoff * 4) / 5 => &prefix[..ws_idx],
        _ => prefix,
    };

    let trimmed = preferred.trim_end();
    if trimmed.is_empty() {
        return None;
    }

    Some(format!("{trimmed}…"))
}

/// Extracts up to 15 case-insensitively deduplicated `#hashtags` (without the leading `#`) from a
/// video's title and full raw description while ignoring URL fragments such as `https://...#top`.
pub fn extract_hashtags(title: Option<&str>, description: Option<&str>) -> Vec<String> {
    let mut hashtags = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for source in [title, description].into_iter().flatten() {
        for token in source.split_whitespace() {
            if token.contains("://")
                || token.to_ascii_lowercase().starts_with("www.")
                || !token.contains('#')
            {
                continue;
            }

            let mut prev_char: Option<char> = None;
            for (idx, ch) in token.char_indices() {
                if ch == '#' {
                    let valid_boundary = prev_char
                        .is_none_or(|prev| !prev.is_alphanumeric() && prev != '_');
                    if valid_boundary {
                        let rest = &token[idx + ch.len_utf8()..];
                        let tag: String = rest
                            .chars()
                            .take_while(|c| c.is_alphanumeric() || *c == '_')
                            .collect();
                        let tag_len = tag.chars().count();
                        if tag_len > 0
                            && tag_len <= MAX_HASHTAG_CHARS
                            && tag.chars().any(char::is_alphabetic)
                            && seen.insert(tag.to_lowercase())
                        {
                            hashtags.push(tag);
                            if hashtags.len() >= MAX_HASHTAGS {
                                return hashtags;
                            }
                        }
                    }
                }
                prev_char = Some(ch);
            }
        }
    }

    hashtags
}

fn normalize_playlist_item(raw: RawPlaylistItem) -> Option<YouTubeApiPlaylistItem> {
    let snippet = raw.snippet?;
    let content_details = raw.content_details;

    let video_id = content_details
        .as_ref()
        .and_then(|details| clean_non_empty(details.video_id.clone()))
        .or_else(|| {
            snippet
                .resource_id
                .as_ref()
                .and_then(|res| clean_non_empty(res.video_id.clone()))
        })?;

    let title = clean_non_empty(snippet.title);
    let owner_name = clean_non_empty(snippet.video_owner_channel_title);
    let owner_channel_id = clean_non_empty(snippet.video_owner_channel_id);

    // YouTube returns placeholder items titled "Private video" or "Deleted video" without an owner
    // channel when videos in a playlist are removed or made private.
    if owner_name.is_none()
        && title.as_deref().is_some_and(|t| {
            t.eq_ignore_ascii_case("private video") || t.eq_ignore_ascii_case("deleted video")
        })
    {
        return None;
    }

    let raw_description = snippet.description.as_deref();
    let caption = raw_description.and_then(extract_description_excerpt);
    let hashtags = extract_hashtags(title.as_deref(), raw_description);
    let owner_url = owner_channel_id
        .as_deref()
        .map(youtube_channel_url);
    let thumbnail_url = snippet
        .thumbnails
        .as_ref()
        .and_then(select_best_thumbnail_url)
        .unwrap_or_else(|| youtube_thumbnail_url(&video_id));
    let saved_at = snippet
        .published_at
        .as_deref()
        .and_then(parse_rfc3339_utc);
    let video_published_at = content_details
        .as_ref()
        .and_then(|details| details.video_published_at.as_deref())
        .and_then(parse_rfc3339_utc);

    Some(YouTubeApiPlaylistItem {
        video_id,
        title,
        caption,
        hashtags,
        owner_name,
        owner_channel_id,
        owner_url,
        thumbnail_url,
        saved_at,
        position: snippet.position,
        video_published_at,
    })
}

async fn parse_youtube_json_response<T: serde::de::DeserializeOwned>(
    response: reqwest::Response,
) -> Result<T, YouTubeApiError> {
    let status = response.status();
    let body_text = response
        .text()
        .await
        .map_err(|error| YouTubeApiError::Network(error.to_string()))?;

    if status.is_success() {
        return serde_json::from_str::<T>(&body_text).map_err(|error| YouTubeApiError::Upstream {
            status: status.as_u16(),
            message: format!("Unexpected JSON payload from YouTube Data API: {error}"),
        });
    }

    Err(classify_youtube_error(status, &body_text))
}

fn classify_youtube_error(status: StatusCode, body_text: &str) -> YouTubeApiError {
    let parsed = serde_json::from_str::<GoogleApiErrorEnvelope>(body_text).ok();
    let reasons: Vec<String> = parsed
        .as_ref()
        .map(|env| {
            env.error
                .errors
                .iter()
                .filter_map(|item| item.reason.as_deref())
                .map(|r| r.to_ascii_lowercase())
                .collect()
        })
        .unwrap_or_default();

    let message = parsed
        .as_ref()
        .and_then(|env| clean_non_empty(env.error.message.clone()))
        .unwrap_or_else(|| {
            let trimmed = body_text.trim();
            if trimmed.is_empty() {
                "Empty error response from YouTube Data API".to_owned()
            } else {
                trimmed.chars().take(240).collect()
            }
        });

    let has_reason = |target: &str| reasons.iter().any(|r| r == target);
    let msg_lower = message.to_ascii_lowercase();

    if status == StatusCode::TOO_MANY_REQUESTS
        || has_reason("quotaexceeded")
        || has_reason("dailylimitexceeded")
        || has_reason("ratelimitexceeded")
        || has_reason("userratelimitexceeded")
        || (msg_lower.contains("exceeded your") && msg_lower.contains("quota"))
    {
        return YouTubeApiError::QuotaExceeded(
            "Daily YouTube Data API quota reached. Please try syncing again later.".to_owned(),
        );
    }

    if status == StatusCode::NOT_FOUND
        || has_reason("playlistnotfound")
        || has_reason("playlistitemsnotaccessible")
        || has_reason("playlistforbidden")
    {
        return YouTubeApiError::PlaylistNotAccessible(
            "Playlist not found or is not accessible. Make sure the playlist is set to Public or Unlisted on YouTube."
                .to_owned(),
        );
    }

    if status == StatusCode::UNAUTHORIZED
        || has_reason("keyinvalid")
        || has_reason("keyexpired")
        || has_reason("iprefererblocked")
        || has_reason("accessnotconfigured")
        || msg_lower.contains("api key not valid")
        || msg_lower.contains("api key expired")
    {
        return YouTubeApiError::Unauthorized(message);
    }

    if status == StatusCode::FORBIDDEN {
        return YouTubeApiError::Unauthorized(message);
    }

    YouTubeApiError::Upstream {
        status: status.as_u16(),
        message,
    }
}

#[derive(Debug, Deserialize)]
struct GoogleApiErrorEnvelope {
    error: GoogleApiErrorBody,
}

#[derive(Debug, Deserialize)]
struct GoogleApiErrorBody {
    message: Option<String>,
    #[serde(default)]
    errors: Vec<GoogleApiErrorDetail>,
}

#[derive(Debug, Deserialize)]
struct GoogleApiErrorDetail {
    reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PlaylistsResponse {
    #[serde(default)]
    items: Vec<RawPlaylist>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylist {
    id: Option<String>,
    snippet: Option<RawPlaylistSnippet>,
    status: Option<RawPlaylistStatus>,
    #[serde(rename = "contentDetails")]
    content_details: Option<RawPlaylistContentDetails>,
}

#[derive(Debug, Default, Deserialize)]
struct RawPlaylistSnippet {
    title: Option<String>,
    description: Option<String>,
    #[serde(rename = "channelTitle")]
    channel_title: Option<String>,
    #[serde(rename = "channelId")]
    channel_id: Option<String>,
    #[serde(rename = "publishedAt")]
    published_at: Option<String>,
    thumbnails: Option<YouTubeThumbnails>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylistStatus {
    #[serde(rename = "privacyStatus")]
    privacy_status: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylistContentDetails {
    #[serde(rename = "itemCount")]
    item_count: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct PlaylistItemsResponse {
    #[serde(default)]
    items: Vec<RawPlaylistItem>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylistItem {
    snippet: Option<RawPlaylistItemSnippet>,
    #[serde(rename = "contentDetails")]
    content_details: Option<RawPlaylistItemContentDetails>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylistItemSnippet {
    #[serde(rename = "publishedAt")]
    published_at: Option<String>,
    title: Option<String>,
    description: Option<String>,
    thumbnails: Option<YouTubeThumbnails>,
    position: Option<i64>,
    #[serde(rename = "resourceId")]
    resource_id: Option<RawResourceId>,
    #[serde(rename = "videoOwnerChannelTitle")]
    video_owner_channel_title: Option<String>,
    #[serde(rename = "videoOwnerChannelId")]
    video_owner_channel_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawResourceId {
    #[serde(rename = "videoId")]
    video_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPlaylistItemContentDetails {
    #[serde(rename = "videoId")]
    video_id: Option<String>,
    #[serde(rename = "videoPublishedAt")]
    video_published_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct YouTubeThumbnails {
    default: Option<YouTubeThumbnail>,
    medium: Option<YouTubeThumbnail>,
    high: Option<YouTubeThumbnail>,
    standard: Option<YouTubeThumbnail>,
    maxres: Option<YouTubeThumbnail>,
}

#[derive(Debug, Deserialize)]
struct YouTubeThumbnail {
    url: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::Query, routing::get};
    use serde_json::json;
    use std::collections::HashMap;

    fn test_config() -> YouTubeApiConfig {
        YouTubeApiConfig {
            api_key: "test-youtube-api-key".to_owned(),
            api_base_url: "http://127.0.0.1:9".to_owned(),
            auto_sync_interval_days: 7,
            manual_sync_cooldown_hours: 12,
            worker_poll_seconds: 21_600,
        }
    }

    #[test]
    fn parses_supported_playlist_urls_and_bare_ids() {
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id(
                "  https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf  "
            )
            .expect("standard playlist URL"),
            "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef&index=3"
            )
            .expect("watch URL with list param"),
            "PL1234567890abcdef"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id(
                "https://youtu.be/dQw4w9WgXcQ?list=UU_x5XG1OV2P6uZZ5FSM9Ttw"
            )
            .expect("youtu.be URL with list param"),
            "UU_x5XG1OV2P6uZZ5FSM9Ttw"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id(
                "https://music.youtube.com/playlist?list=OLAK5uy_k1234567890abcdef"
            )
            .expect("YouTube Music playlist URL"),
            "OLAK5uy_k1234567890abcdef"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id(
                "https://m.youtube.com/playlist?list=FLabcdef123456"
            )
            .expect("mobile YouTube URL"),
            "FLabcdef123456"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id("youtube.com/playlist?list=PLschemeLess1234")
                .expect("protocol-less YouTube URL"),
            "PLschemeLess1234"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id("PLbareId_1234-5678")
                .expect("bare PL playlist ID"),
            "PLbareId_1234-5678"
        );
        assert_eq!(
            YouTubeDataApiClient::parse_playlist_id("OLAK5uy_nAbCdEfGhIjKlMnOpQrStUvWxYz")
                .expect("bare OLAK5uy_ playlist ID"),
            "OLAK5uy_nAbCdEfGhIjKlMnOpQrStUvWxYz"
        );
    }

    #[test]
    fn rejects_watch_later_liked_videos_and_invalid_inputs() {
        for wl_ll in [
            "WL",
            "wl",
            "https://www.youtube.com/playlist?list=WL",
            "LL",
            "ll",
            "https://music.youtube.com/playlist?list=LL",
        ] {
            let err = YouTubeDataApiClient::parse_playlist_id(wl_ll)
                .expect_err("WL and LL must be rejected as PrivateSystemPlaylist");
            assert!(
                matches!(err, YouTubeApiError::PrivateSystemPlaylist(_)),
                "expected PrivateSystemPlaylist for {wl_ll}, got {err:?}"
            );
            assert!(err.to_string().contains("Takeout"));
        }

        for invalid in [
            "",
            "   ",
            "short",
            "https://vimeo.com/playlist?list=PL1234567890",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "ftp://youtube.com/playlist?list=PL1234567890",
            "PLwith spaces 12345",
            "PLwith$pecial!chars",
        ] {
            let err = YouTubeDataApiClient::parse_playlist_id(invalid)
                .expect_err("invalid playlist input must fail");
            assert!(
                matches!(err, YouTubeApiError::InvalidPlaylistInput(_)),
                "expected InvalidPlaylistInput for {invalid:?}, got {err:?}"
            );
        }
    }

    #[test]
    fn extracts_clean_description_excerpt_respecting_char_boundaries() {
        assert_eq!(extract_description_excerpt("   \n\r\n  \t  "), None);

        let messy = "  Hello    world!\r\n\r\n\n   Second\t\tline here.  \n\n  Third line. ";
        assert_eq!(
            extract_description_excerpt(messy).as_deref(),
            Some("Hello world!\nSecond line here.\nThird line.")
        );

        // Multi-byte Unicode description over 600 chars must truncate safely without panicking.
        let long_unicode = "🚀 Rust systems programming café guide ".repeat(30);
        let excerpt = extract_description_excerpt(&long_unicode).expect("non-empty excerpt");
        assert!(excerpt.chars().count() <= MAX_DESCRIPTION_EXCERPT_CHARS);
        assert!(excerpt.ends_with('…'));
    }

    #[test]
    fn extracts_deduplicated_hashtags_and_ignores_url_fragments() {
        let title = Some("Building Async Rust APIs #Rust #Backend");
        let desc = Some(
            "Check docs at https://docs.rs/tokio#runtime and www.example.com/guide#intro.\n\
             Part #1 of #rust, (#Tokio), #postgres! #web3 #100DaysOfCode #12345",
        );

        let tags = extract_hashtags(title, desc);
        assert_eq!(
            tags,
            vec!["Rust", "Backend", "Tokio", "postgres", "web3", "100DaysOfCode"]
        );

        // Caps at 15 tags.
        let many: String = (1..=25).map(|i| format!("#tag{i} ")).collect();
        assert_eq!(extract_hashtags(None, Some(&many)).len(), MAX_HASHTAGS);
    }

    #[test]
    fn parses_playlist_and_item_json_payloads_and_classifies_errors() {
        let playlist_json = json!({
            "items": [{
                "id": "PLdemo123456",
                "snippet": {
                    "title": "Rust Systems",
                    "description": "Talks on Rust   and Postgres\n\n\n#rust",
                    "channelTitle": "Alice Dev",
                    "channelId": "UCalice123",
                    "publishedAt": "2025-01-10T10:00:00Z",
                    "thumbnails": {
                        "default": { "url": "https://i.ytimg.com/default.jpg" },
                        "high": { "url": "https://i.ytimg.com/high.jpg" },
                        "standard": { "url": "https://i.ytimg.com/standard.jpg" }
                    }
                },
                "status": { "privacyStatus": "public" },
                "contentDetails": { "itemCount": 12 }
            }]
        });
        let parsed_playlist: PlaylistsResponse =
            serde_json::from_value(playlist_json).expect("deserialize PlaylistsResponse");
        assert_eq!(parsed_playlist.items.len(), 1);
        let thumbs = parsed_playlist.items[0]
            .snippet
            .as_ref()
            .and_then(|s| s.thumbnails.as_ref())
            .expect("thumbnails present");
        assert_eq!(
            select_best_thumbnail_url(thumbs).as_deref(),
            Some("https://i.ytimg.com/standard.jpg")
        );

        let items_json = json!({
            "nextPageToken": "tok-next",
            "items": [
                {
                    "snippet": {
                        "publishedAt": "2025-02-01T12:00:00Z",
                        "title": "Tokio Internals #rust",
                        "description": "Async runtime guide.\n\n#tokio #Rust",
                        "position": 0,
                        "resourceId": { "videoId": "vidOne11111" },
                        "videoOwnerChannelTitle": "Systems Weekly",
                        "videoOwnerChannelId": "UCsys123"
                    },
                    "contentDetails": {
                        "videoId": "vidOne11111",
                        "videoPublishedAt": "2025-01-20T09:00:00Z"
                    }
                },
                {
                    "snippet": {
                        "title": "Private video",
                        "resourceId": { "videoId": "privVid2222" }
                    },
                    "contentDetails": { "videoId": "privVid2222" }
                },
                {
                    "snippet": {
                        "title": "Deleted video",
                        "resourceId": { "videoId": "delVid33333" }
                    },
                    "contentDetails": { "videoId": "delVid33333" }
                }
            ]
        });
        let parsed_items: PlaylistItemsResponse =
            serde_json::from_value(items_json).expect("deserialize PlaylistItemsResponse");
        assert_eq!(parsed_items.next_page_token.as_deref(), Some("tok-next"));
        let normalized: Vec<YouTubeApiPlaylistItem> = parsed_items
            .items
            .into_iter()
            .filter_map(normalize_playlist_item)
            .collect();
        assert_eq!(normalized.len(), 1);
        assert_eq!(normalized[0].video_id, "vidOne11111");
        assert_eq!(normalized[0].hashtags, vec!["rust", "tokio"]);
        assert_eq!(
            normalized[0].owner_url.as_deref(),
            Some("https://www.youtube.com/channel/UCsys123")
        );
        assert_eq!(
            normalized[0].thumbnail_url,
            "https://i.ytimg.com/vi/vidOne11111/hqdefault.jpg"
        );

        let quota_err = classify_youtube_error(
            StatusCode::FORBIDDEN,
            r#"{"error":{"code":403,"message":"quota exceeded","errors":[{"reason":"quotaExceeded"}]}}"#,
        );
        assert!(matches!(quota_err, YouTubeApiError::QuotaExceeded(_)));

        let invalid_key_err = classify_youtube_error(
            StatusCode::BAD_REQUEST,
            r#"{"error":{"code":400,"message":"API key not valid.","errors":[{"reason":"keyInvalid"}]}}"#,
        );
        assert!(matches!(invalid_key_err, YouTubeApiError::Unauthorized(_)));

        let missing_err = classify_youtube_error(
            StatusCode::NOT_FOUND,
            r#"{"error":{"code":404,"message":"Playlist cannot be found.","errors":[{"reason":"playlistNotFound"}]}}"#,
        );
        assert!(matches!(missing_err, YouTubeApiError::PlaylistNotAccessible(_)));
    }

    #[tokio::test]
    async fn fetches_playlist_metadata_paginates_items_and_handles_errors() {
        let app = Router::new()
            .route(
                "/playlists",
                get(|Query(params): Query<HashMap<String, String>>| async move {
                    match params.get("id").map(String::as_str) {
                        Some("PLpublic12345") => (
                            axum::http::StatusCode::OK,
                            Json(json!({
                                "items": [{
                                    "id": "PLpublic12345",
                                    "snippet": {
                                        "title": "Rust Talks",
                                        "description": "Best systems talks\n\n#rust",
                                        "channelTitle": "Alice Dev",
                                        "channelId": "UCalice123",
                                        "publishedAt": "2025-01-10T10:00:00Z",
                                        "thumbnails": {
                                            "default": { "url": "https://i.ytimg.com/default.jpg" },
                                            "standard": { "url": "https://i.ytimg.com/standard.jpg" }
                                        }
                                    },
                                    "status": { "privacyStatus": "unlisted" },
                                    "contentDetails": { "itemCount": 2 }
                                }]
                            })),
                        ),
                        Some("PLprivate1234") => (
                            axum::http::StatusCode::OK,
                            Json(json!({
                                "items": [{
                                    "id": "PLprivate1234",
                                    "snippet": { "title": "Secret" },
                                    "status": { "privacyStatus": "private" }
                                }]
                            })),
                        ),
                        Some("PLquota123456") => (
                            axum::http::StatusCode::FORBIDDEN,
                            Json(json!({
                                "error": {
                                    "code": 403,
                                    "message": "The request cannot be completed because you have exceeded your quota.",
                                    "errors": [{ "reason": "quotaExceeded" }]
                                }
                            })),
                        ),
                        _ => (axum::http::StatusCode::OK, Json(json!({ "items": [] }))),
                    }
                }),
            )
            .route(
                "/playlistItems",
                get(|Query(params): Query<HashMap<String, String>>| async move {
                    if !params.contains_key("pageToken") {
                        Json(json!({
                            "nextPageToken": "page-2",
                            "items": [
                                {
                                    "snippet": {
                                        "publishedAt": "2025-02-01T12:00:00Z",
                                        "title": "Tokio Internals #rust",
                                        "description": "Deep dive into async executors.\n\n#tokio #Rust",
                                        "position": 0,
                                        "resourceId": { "videoId": "vidOne11111" },
                                        "videoOwnerChannelTitle": "Systems Weekly",
                                        "videoOwnerChannelId": "UCsys123",
                                        "thumbnails": {
                                            "high": { "url": "https://i.ytimg.com/vi/vidOne11111/hqdefault.jpg" }
                                        }
                                    },
                                    "contentDetails": {
                                        "videoId": "vidOne11111",
                                        "videoPublishedAt": "2025-01-20T09:00:00Z"
                                    }
                                },
                                {
                                    "snippet": {
                                        "title": "Private video",
                                        "description": "This video is private.",
                                        "resourceId": { "videoId": "privVid2222" }
                                    },
                                    "contentDetails": { "videoId": "privVid2222" }
                                },
                                {
                                    "snippet": {
                                        "title": "Deleted video",
                                        "description": "This video is unavailable.",
                                        "resourceId": { "videoId": "delVid33333" }
                                    },
                                    "contentDetails": { "videoId": "delVid33333" }
                                }
                            ]
                        }))
                    } else {
                        Json(json!({
                            "items": [
                                {
                                    "snippet": {
                                        "publishedAt": "2025-02-02T15:30:00Z",
                                        "title": "SQLx Tips",
                                        "description": "  Clean queries  ",
                                        "position": 1,
                                        "resourceId": { "videoId": "vidTwo22222" },
                                        "videoOwnerChannelTitle": "Postgres Lab",
                                        "videoOwnerChannelId": "UCpg456"
                                    },
                                    "contentDetails": { "videoId": "vidTwo22222" }
                                }
                            ]
                        }))
                    }
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock YouTube server");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = YouTubeDataApiClient::with_base_url(test_config(), format!("http://{addr}"));

        let meta = client
            .fetch_playlist_metadata("PLpublic12345")
            .await
            .expect("fetch public/unlisted metadata");
        assert_eq!(meta.title, "Rust Talks");
        assert_eq!(meta.channel_title.as_deref(), Some("Alice Dev"));
        assert_eq!(meta.privacy_status.as_deref(), Some("unlisted"));
        assert_eq!(
            meta.thumbnail_url.as_deref(),
            Some("https://i.ytimg.com/standard.jpg")
        );
        assert_eq!(meta.item_count, Some(2));

        let private_err = client
            .fetch_playlist_metadata("PLprivate1234")
            .await
            .expect_err("private playlist must fail");
        assert!(matches!(private_err, YouTubeApiError::PlaylistNotAccessible(_)));

        let missing_err = client
            .fetch_playlist_metadata("PLmissing1234")
            .await
            .expect_err("missing playlist must fail");
        assert!(matches!(missing_err, YouTubeApiError::PlaylistNotAccessible(_)));

        let quota_err = client
            .fetch_playlist_metadata("PLquota123456")
            .await
            .expect_err("quota exceeded must map cleanly");
        assert!(matches!(quota_err, YouTubeApiError::QuotaExceeded(_)));

        let items = client
            .fetch_playlist_items("PLpublic12345", DEFAULT_MAX_PLAYLIST_PAGES)
            .await
            .expect("paginate playlist items");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].video_id, "vidOne11111");
        assert_eq!(items[0].hashtags, vec!["rust", "tokio"]);
        assert_eq!(
            items[0].owner_url.as_deref(),
            Some("https://www.youtube.com/channel/UCsys123")
        );
        assert_eq!(items[1].video_id, "vidTwo22222");
        assert_eq!(items[1].caption.as_deref(), Some("Clean queries"));
        // Falls back to deterministic hqdefault thumbnail when thumbnails omitted.
        assert_eq!(
            items[1].thumbnail_url,
            "https://i.ytimg.com/vi/vidTwo22222/hqdefault.jpg"
        );

        server.abort();
    }
}
