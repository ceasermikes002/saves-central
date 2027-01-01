//! X API v2 response models, domain normalization, and integration status DTOs.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// OAuth 2.0 token payload returned by `POST /2/oauth2/token`.
#[derive(Debug, Clone, Deserialize)]
pub struct XTokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<i64>,
    pub scope: Option<String>,
    #[allow(dead_code)]
    pub token_type: Option<String>,
}

/// Wrapper returned by `GET /2/users/me`.
#[derive(Debug, Clone, Deserialize)]
pub struct XMeResponse {
    pub data: XUser,
}

/// Author or authenticated account profile returned by X API v2.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XUser {
    pub id: String,
    pub name: Option<String>,
    pub username: Option<String>,
    pub profile_image_url: Option<String>,
    pub verified: Option<bool>,
}

/// Paginated response from `GET /2/users/{id}/bookmarks`.
#[derive(Debug, Clone, Deserialize)]
pub struct XBookmarksResponse {
    #[serde(default)]
    pub data: Option<Vec<XTweet>>,
    #[serde(default)]
    pub includes: Option<XIncludes>,
    #[serde(default)]
    pub meta: Option<XPageMeta>,
}

/// Expanded objects accompanying a bookmarks response.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct XIncludes {
    #[serde(default)]
    pub users: Vec<XUser>,
    #[serde(default)]
    pub media: Vec<XMedia>,
}

/// Pagination metadata returned by X API v2 endpoints.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct XPageMeta {
    pub next_token: Option<String>,
    #[allow(dead_code)]
    pub result_count: Option<usize>,
}

/// Long-form X Premium post body when present on a tweet.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XNoteTweet {
    pub text: Option<String>,
}

/// Tweet entity metadata (hashtags, URLs).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct XEntities {
    #[serde(default)]
    pub hashtags: Vec<XHashtagEntity>,
    #[serde(default)]
    pub urls: Vec<XUrlEntity>,
}

/// Hashtag entry within `tweet.entities.hashtags`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XHashtagEntity {
    pub tag: String,
}

/// Expanded URL entry within `tweet.entities.urls`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XUrlEntity {
    pub url: Option<String>,
    pub expanded_url: Option<String>,
    pub display_url: Option<String>,
    pub title: Option<String>,
}

/// Media attachment keys on a tweet.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct XAttachments {
    #[serde(default)]
    pub media_keys: Vec<String>,
}

/// Public engagement counters for a tweet.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct XPublicMetrics {
    pub retweet_count: Option<i64>,
    pub reply_count: Option<i64>,
    pub like_count: Option<i64>,
    pub quote_count: Option<i64>,
    pub bookmark_count: Option<i64>,
    pub impression_count: Option<i64>,
}

/// Media attachment expanded via `expansions=attachments.media_keys`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XMedia {
    pub media_key: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub url: Option<String>,
    pub preview_image_url: Option<String>,
    pub alt_text: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// Bookmarked post object returned by `GET /2/users/{id}/bookmarks`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XTweet {
    pub id: String,
    pub text: String,
    pub author_id: Option<String>,
    pub created_at: Option<DateTime<Utc>>,
    pub lang: Option<String>,
    pub entities: Option<XEntities>,
    pub attachments: Option<XAttachments>,
    pub public_metrics: Option<XPublicMetrics>,
    pub note_tweet: Option<XNoteTweet>,
}

/// Response returned by `GET /2/users/{id}/bookmarks/folders`.
#[derive(Debug, Clone, Deserialize)]
pub struct XBookmarkFoldersResponse {
    #[serde(default)]
    pub data: Option<Vec<XBookmarkFolder>>,
    #[serde(default)]
    pub meta: Option<XPageMeta>,
}

/// Custom X Premium bookmark folder metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XBookmarkFolder {
    pub id: String,
    pub name: String,
}

/// Response returned by `GET /2/users/{id}/bookmarks/folders/{folder_id}`.
#[derive(Debug, Clone, Deserialize)]
pub struct XFolderBookmarksResponse {
    #[serde(default)]
    pub data: Option<Vec<XFolderBookmarkRef>>,
    #[serde(default)]
    pub meta: Option<XPageMeta>,
}

/// Tweet ID reference within a bookmark folder.
#[derive(Debug, Clone, Deserialize)]
pub struct XFolderBookmarkRef {
    pub id: String,
}

/// Normalized X bookmark ready to upsert into `saved_items`.
#[derive(Debug, Clone)]
pub struct NormalizedXBookmark {
    pub tweet_id: String,
    pub url: String,
    pub canonical_url: String,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: DateTime<Utc>,
    pub raw_data: Value,
}

/// Public connection and sync-cadence summary returned by `GET /api/v1/integrations/x/status`.
#[derive(Debug, Clone, Serialize)]
pub struct XConnectionStatusResponse {
    pub account_id: Uuid,
    pub account_slot: String,
    pub account_label: String,
    pub configured: bool,
    pub connected: bool,
    pub status: Option<String>,
    pub x_user_id: Option<String>,
    pub x_username: Option<String>,
    pub x_display_name: Option<String>,
    pub sync_in_progress: bool,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub last_manual_sync_at: Option<DateTime<Utc>>,
    pub next_manual_sync_at: Option<DateTime<Utc>>,
    pub next_scheduled_sync_at: Option<DateTime<Utc>>,
    pub can_manual_sync: bool,
    pub last_sync_error: Option<String>,
    pub last_batch_id: Option<Uuid>,
    pub total_saved_items: i64,
    pub auto_sync_interval_days: i64,
    pub manual_sync_cooldown_hours: i64,
}

/// Normalizes an X API v2 tweet plus expanded author/media lookups into a Saves Central row.
///
/// X's bookmarks endpoint does not return a `bookmarked_at` timestamp; callers pass a monotonic
/// `saved_at` timestamp derived from the sync run time and bookmark list position so newest saves
/// sort first in the library.
pub fn normalize_tweet(
    tweet: &XTweet,
    users_by_id: &HashMap<&str, &XUser>,
    media_by_key: &HashMap<&str, &XMedia>,
    saved_at: DateTime<Utc>,
) -> NormalizedXBookmark {
    let author = tweet
        .author_id
        .as_deref()
        .and_then(|id| users_by_id.get(id).copied());

    let owner_username = author
        .and_then(|user| user.username.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);

    let owner_name = author
        .and_then(|user| user.name.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);

    let owner_url = owner_username
        .as_deref()
        .map(|username| format!("https://x.com/{username}"));

    let canonical_url = match owner_username.as_deref() {
        Some(username) => format!("https://x.com/{username}/status/{}", tweet.id),
        None => format!("https://x.com/i/web/status/{}", tweet.id),
    };

    let full_text = tweet
        .note_tweet
        .as_ref()
        .and_then(|note| note.text.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| tweet.text.trim());

    let caption = if full_text.is_empty() {
        None
    } else {
        Some(full_text.to_owned())
    };

    let mut seen_tags = HashSet::new();
    let hashtags: Vec<String> = tweet
        .entities
        .as_ref()
        .map(|entities| {
            entities
                .hashtags
                .iter()
                .map(|item| item.tag.trim().trim_start_matches('#'))
                .filter(|tag| !tag.is_empty())
                .filter(|tag| seen_tags.insert(tag.to_ascii_lowercase()))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();

    let resolved_media: Vec<Value> = tweet
        .attachments
        .as_ref()
        .map(|attachments| {
            attachments
                .media_keys
                .iter()
                .filter_map(|key| media_by_key.get(key.as_str()).copied())
                .map(|media| {
                    json!({
                        "media_key": media.media_key,
                        "type": media.media_type,
                        "url": media.url,
                        "preview_image_url": media.preview_image_url,
                        "alt_text": media.alt_text,
                        "width": media.width,
                        "height": media.height,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let raw_data = json!({
        "tweet_id": tweet.id,
        "text": full_text,
        "tweet_created_at": tweet.created_at,
        "lang": tweet.lang,
        "author": author.map(|user| json!({
            "id": user.id,
            "name": user.name,
            "username": user.username,
            "profile_image_url": user.profile_image_url,
            "verified": user.verified,
        })),
        "media": resolved_media,
        "urls": tweet.entities.as_ref().map(|e| &e.urls),
        "public_metrics": tweet.public_metrics,
    });

    NormalizedXBookmark {
        tweet_id: tweet.id.clone(),
        url: canonical_url.clone(),
        canonical_url,
        caption,
        hashtags,
        owner_name,
        owner_username,
        owner_url,
        saved_at,
        raw_data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_tweet_with_note_tweet_author_media_and_deduped_hashtags() {
        let author = XUser {
            id: "42".to_owned(),
            name: Some("Ada Lovelace".to_owned()),
            username: Some("ada".to_owned()),
            profile_image_url: Some("https://pbs.twimg.com/profile.jpg".to_owned()),
            verified: Some(true),
        };
        let media = XMedia {
            media_key: "3_999".to_owned(),
            media_type: "photo".to_owned(),
            url: Some("https://pbs.twimg.com/media/abc.jpg".to_owned()),
            preview_image_url: None,
            alt_text: Some("Diagram".to_owned()),
            width: Some(1200),
            height: Some(800),
        };
        let tweet = XTweet {
            id: "1800123456789".to_owned(),
            text: "Truncated preview...".to_owned(),
            author_id: Some("42".to_owned()),
            created_at: None,
            lang: Some("en".to_owned()),
            entities: Some(XEntities {
                hashtags: vec![
                    XHashtagEntity {
                        tag: "Rust".to_owned(),
                    },
                    XHashtagEntity {
                        tag: "rust".to_owned(),
                    },
                    XHashtagEntity {
                        tag: "postgres".to_owned(),
                    },
                ],
                urls: vec![],
            }),
            attachments: Some(XAttachments {
                media_keys: vec!["3_999".to_owned()],
            }),
            public_metrics: Some(XPublicMetrics {
                like_count: Some(10),
                retweet_count: Some(2),
                reply_count: Some(1),
                quote_count: Some(0),
                bookmark_count: Some(5),
                impression_count: Some(500),
            }),
            note_tweet: Some(XNoteTweet {
                text: Some("Full long-form post text".to_owned()),
            }),
        };

        let users = HashMap::from([(author.id.as_str(), &author)]);
        let media_map = HashMap::from([(media.media_key.as_str(), &media)]);
        let now = Utc::now();

        let normalized = normalize_tweet(&tweet, &users, &media_map, now);
        assert_eq!(normalized.tweet_id, "1800123456789");
        assert_eq!(
            normalized.canonical_url,
            "https://x.com/ada/status/1800123456789"
        );
        assert_eq!(
            normalized.caption.as_deref(),
            Some("Full long-form post text")
        );
        assert_eq!(normalized.hashtags, vec!["Rust", "postgres"]);
        assert_eq!(normalized.owner_username.as_deref(), Some("ada"));
        assert_eq!(normalized.owner_url.as_deref(), Some("https://x.com/ada"));
        assert_eq!(normalized.raw_data["media"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn falls_back_to_web_status_url_when_author_missing() {
        let tweet = XTweet {
            id: "12345".to_owned(),
            text: "Hello world".to_owned(),
            author_id: None,
            created_at: None,
            lang: None,
            entities: None,
            attachments: None,
            public_metrics: None,
            note_tweet: None,
        };

        let normalized = normalize_tweet(&tweet, &HashMap::new(), &HashMap::new(), Utc::now());
        assert_eq!(normalized.canonical_url, "https://x.com/i/web/status/12345");
        assert!(normalized.owner_username.is_none());
    }
}
