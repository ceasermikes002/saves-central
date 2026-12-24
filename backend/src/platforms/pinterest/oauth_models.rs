//! Pinterest API v5 OAuth 2.0, board, pin, and connection status models.

use super::model::{PinterestBoard, PinterestImport, PinterestSavedItem};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

/// OAuth 2.0 token response from `POST /v5/oauth/token`.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestTokenResponse {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_in: Option<i64>,
    #[serde(default)]
    pub scope: Option<String>,
}

/// Authenticated Pinterest user profile returned by `GET /v5/user_account`.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestUserAccount {
    #[serde(default)]
    pub id: Option<String>,
    pub username: String,
    #[serde(default)]
    pub business_name: Option<String>,
}

/// Paginated response wrapper returned by `GET /v5/boards`.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestBoardsResponse {
    #[serde(default)]
    pub items: Vec<PinterestApiBoard>,
    #[serde(default)]
    pub bookmark: Option<String>,
}

/// Single board object from Pinterest API v5.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestApiBoard {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub privacy: Option<String>,
}

/// Paginated response wrapper returned by `GET /v5/pins` and `GET /v5/boards/{id}/pins`.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestPinsResponse {
    #[serde(default)]
    pub items: Vec<PinterestApiPin>,
    #[serde(default)]
    pub bookmark: Option<String>,
}

/// Owner summary attached to a Pinterest API v5 pin.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestBoardOwner {
    #[serde(default)]
    pub username: Option<String>,
}

/// Single image size variant inside `pin.media.images`.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestImageVariant {
    pub url: String,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

/// Media payload inside a Pinterest API v5 pin (`image`, `video`, `multiple_images`, etc.).
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestPinMedia {
    #[serde(default)]
    pub media_type: Option<String>,
    #[serde(default)]
    pub images: Option<HashMap<String, PinterestImageVariant>>,
    #[serde(default)]
    pub cover_image_url: Option<String>,
    #[serde(default)]
    pub items: Option<Vec<PinterestPinMediaItem>>,
}

/// Carousel/story slide item inside `multiple_images` / `multiple_mixed` media.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestPinMediaItem {
    #[serde(default)]
    pub images: Option<HashMap<String, PinterestImageVariant>>,
    #[serde(default)]
    pub cover_image_url: Option<String>,
}

/// Single pin object returned by Pinterest API v5.
#[derive(Debug, Clone, Deserialize)]
pub struct PinterestApiPin {
    pub id: String,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub link: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub alt_text: Option<String>,
    #[serde(default)]
    pub board_id: Option<String>,
    #[serde(default)]
    pub board_owner: Option<PinterestBoardOwner>,
    #[serde(default)]
    pub media: Option<PinterestPinMedia>,
    #[serde(default)]
    pub dominant_color: Option<String>,
    #[serde(default)]
    pub creative_type: Option<String>,
}

/// Connection & sync status returned by `GET /api/v1/integrations/pinterest/status`.
#[derive(Debug, Clone, Serialize)]
pub struct PinterestConnectionStatusResponse {
    pub configured: bool,
    pub sandbox: bool,
    pub connected: bool,
    pub status: Option<String>,
    pub pinterest_user_id: Option<String>,
    pub pinterest_username: Option<String>,
    pub pinterest_display_name: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub next_scheduled_sync_at: Option<DateTime<Utc>>,
    pub last_manual_sync_at: Option<DateTime<Utc>>,
    pub next_manual_sync_at: Option<DateTime<Utc>>,
    pub manual_sync_available: bool,
    pub sync_in_progress: bool,
    pub last_sync_error: Option<String>,
    pub saved_item_count: i64,
    pub auto_sync_interval_days: i64,
    pub manual_sync_cooldown_hours: i64,
}

fn clean_opt(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn pick_best_image(images: &HashMap<String, PinterestImageVariant>) -> (Option<String>, Option<String>) {
    // Prefer crisp display size (~600x or 736x) for fast loading and keep the widest variant
    // as `original_url` for downloads and fallback.
    let display = ["600x", "400x300", "1200x", "originals", "150x150"]
        .iter()
        .find_map(|key| images.get(*key).map(|v| v.url.clone()))
        .or_else(|| images.values().next().map(|v| v.url.clone()));

    let original = images
        .get("originals")
        .or_else(|| images.get("1200x"))
        .or_else(|| {
            images
                .values()
                .max_by_key(|v| v.width.unwrap_or(0).saturating_mul(v.height.unwrap_or(1)))
        })
        .map(|v| v.url.clone());

    (display, original)
}

fn extract_hashtags(title: Option<&str>, description: Option<&str>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut tags = Vec::new();
    for text in [title, description].into_iter().flatten() {
        for word in text.split_whitespace() {
            let trimmed = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '#' && c != '_');
            if let Some(tag) = trimmed.strip_prefix('#') {
                let clean = tag.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '_');
                if !clean.is_empty() && clean.len() <= 64 {
                    let lower = clean.to_lowercase();
                    if seen.insert(lower.clone()) {
                        tags.push(lower);
                    }
                }
            }
        }
    }
    tags
}

fn build_pin_media_json(pin: &PinterestApiPin) -> (Vec<Value>, bool) {
    let Some(media) = pin.media.as_ref() else {
        return (Vec::new(), false);
    };

    let media_type = media.media_type.as_deref().unwrap_or("image");
    let is_video = media_type.contains("video");
    let alt_text = clean_opt(pin.alt_text.as_deref()).or_else(|| clean_opt(pin.title.as_deref()));

    let mut entries = Vec::new();

    if let Some(items) = media.items.as_ref() {
        for slide in items {
            let (url, original) = slide
                .images
                .as_ref()
                .map(pick_best_image)
                .unwrap_or((None, None));
            let resolved = url.or_else(|| clean_opt(slide.cover_image_url.as_deref()));
            if let Some(img_url) = resolved {
                entries.push(json!({
                    "type": if is_video { "video" } else { "photo" },
                    "url": img_url,
                    "original_url": original,
                    "alt_text": alt_text,
                }));
            }
        }
    }

    if entries.is_empty() {
        let (url, original) = media
            .images
            .as_ref()
            .map(pick_best_image)
            .unwrap_or((None, None));
        let resolved = url.or_else(|| clean_opt(media.cover_image_url.as_deref()));
        if let Some(img_url) = resolved {
            entries.push(json!({
                "type": if is_video { "video" } else { "photo" },
                "url": img_url,
                "original_url": original,
                "alt_text": alt_text,
            }));
        }
    }

    (entries, is_video)
}

fn parse_pin_created_at(raw: Option<&str>) -> Option<DateTime<Utc>> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.with_timezone(&Utc));
    }
    chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|ndt| ndt.and_utc())
}

/// Converts Pinterest API v5 boards and pins into the canonical [`PinterestImport`] structure
/// used by `platforms::pinterest::importer::persist`, ensuring OAuth-synced pins deduplicate
/// identically with HTML-exported pins (`pinterest:pin:{id}`).
pub fn normalize_api_sync(
    boards: &[PinterestApiBoard],
    board_pins: &[(String, Vec<PinterestApiPin>)],
    loose_pins: &[PinterestApiPin],
    fallback_username: Option<&str>,
) -> PinterestImport {
    let board_by_id: HashMap<&str, &PinterestApiBoard> =
        boards.iter().map(|board| (board.id.as_str(), board)).collect();

    let mut item_order: Vec<String> = Vec::new();
    let mut items_by_key: HashMap<String, PinterestSavedItem> = HashMap::new();
    let mut board_item_sets: HashMap<String, HashSet<String>> = HashMap::new();
    let mut board_item_lists: HashMap<String, Vec<String>> = HashMap::new();

    let mut ingest_pin = |pin: &PinterestApiPin, explicit_board_id: Option<&str>| {
        let pin_id = pin.id.trim();
        if pin_id.is_empty() {
            return;
        }

        let identity_key = format!("pinterest:pin:{pin_id}");
        let board_id = explicit_board_id.or(pin.board_id.as_deref());
        let board = board_id.and_then(|id| board_by_id.get(id).copied());

        if let Some(board) = board {
            let set = board_item_sets.entry(board.id.clone()).or_default();
            if set.insert(identity_key.clone()) {
                board_item_lists
                    .entry(board.id.clone())
                    .or_default()
                    .push(identity_key.clone());
            }
        }

        if items_by_key.contains_key(&identity_key) {
            return;
        }

        let canonical_url = format!("https://www.pinterest.com/pin/{pin_id}/");
        let title = clean_opt(pin.title.as_deref());
        let caption = clean_opt(pin.description.as_deref());
        let hashtags = extract_hashtags(title.as_deref(), caption.as_deref());
        let owner_name = pin
            .board_owner
            .as_ref()
            .and_then(|owner| clean_opt(owner.username.as_deref()))
            .or_else(|| clean_opt(fallback_username));
        let owner_url = owner_name
            .as_deref()
            .map(|username| format!("https://www.pinterest.com/{username}/"));
        let canonical_link = clean_opt(pin.link.as_deref());
        let saved_at = parse_pin_created_at(pin.created_at.as_deref());
        let (media, is_video) = build_pin_media_json(pin);
        let is_private = board
            .and_then(|b| b.privacy.as_deref())
            .map(|privacy| {
                privacy.eq_ignore_ascii_case("SECRET") || privacy.eq_ignore_ascii_case("PROTECTED")
            })
            .unwrap_or(false);

        let raw_data = json!({
            "source": "pinterest_oauth_v5",
            "pin_id": pin_id,
            "board_id": board_id,
            "board_name": board.map(|b| b.name.as_str()),
            "canonical_link": canonical_link,
            "dominant_color": pin.dominant_color,
            "creative_type": pin.creative_type,
            "is_video": is_video,
            "is_private": is_private,
            "alive": true,
            "media": media,
        });

        item_order.push(identity_key.clone());
        items_by_key.insert(
            identity_key.clone(),
            PinterestSavedItem {
                identity_key,
                external_id: pin_id.to_owned(),
                url: canonical_url.clone(),
                canonical_url,
                title,
                caption,
                hashtags,
                owner_name,
                owner_url,
                saved_at,
                raw_data,
            },
        );
    };

    for (board_id, pins) in board_pins {
        for pin in pins {
            ingest_pin(pin, Some(board_id.as_str()));
        }
    }
    for pin in loose_pins {
        ingest_pin(pin, None);
    }

    let mut collections = Vec::new();
    let mut seen_board_names = HashSet::new();
    for board in boards {
        let name = board.name.trim();
        if name.is_empty() || name.eq_ignore_ascii_case("other") {
            continue;
        }
        let lower = name.to_lowercase();
        if !seen_board_names.insert(lower) {
            continue;
        }
        let item_keys = board_item_lists.remove(&board.id).unwrap_or_default();
        collections.push(PinterestBoard {
            name: name.to_owned(),
            source_name: name.to_owned(),
            collection_type: Some("pinterest_board".to_owned()),
            privacy: board.privacy.clone(),
            raw_data: json!({
                "source": "pinterest_oauth_v5",
                "board_id": board.id,
                "name": name,
                "description": board.description,
                "privacy": board.privacy,
            }),
            item_keys,
        });
    }

    let items = item_order
        .into_iter()
        .filter_map(|key| items_by_key.remove(&key))
        .collect();

    PinterestImport {
        items,
        collections,
        discrepancies: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_boards_and_pins_into_canonical_import() {
        let boards = vec![
            PinterestApiBoard {
                id: "b1".to_owned(),
                name: "Interior Inspo".to_owned(),
                description: Some("Warm rooms".to_owned()),
                privacy: Some("PUBLIC".to_owned()),
            },
            PinterestApiBoard {
                id: "b2".to_owned(),
                name: "Secret Gifts".to_owned(),
                description: None,
                privacy: Some("SECRET".to_owned()),
            },
        ];

        let mut images = HashMap::new();
        images.insert(
            "600x".to_owned(),
            PinterestImageVariant {
                url: "https://i.pinimg.com/600x/aa/bb/cc.jpg".to_owned(),
                width: Some(600),
                height: Some(900),
            },
        );
        images.insert(
            "originals".to_owned(),
            PinterestImageVariant {
                url: "https://i.pinimg.com/originals/aa/bb/cc.jpg".to_owned(),
                width: Some(1200),
                height: Some(1800),
            },
        );

        let pin = PinterestApiPin {
            id: "987654321".to_owned(),
            created_at: Some("2026-05-12T16:20:00Z".to_owned()),
            link: Some("https://example.com/lamp".to_owned()),
            title: Some("Mid-century lamp #lighting".to_owned()),
            description: Some("Warm paper shade #interiors".to_owned()),
            alt_text: Some("Paper lamp on oak table".to_owned()),
            board_id: Some("b2".to_owned()),
            board_owner: Some(PinterestBoardOwner {
                username: Some("ada".to_owned()),
            }),
            media: Some(PinterestPinMedia {
                media_type: Some("image".to_owned()),
                images: Some(images),
                cover_image_url: None,
                items: None,
            }),
            dominant_color: Some("#8c4a32".to_owned()),
            creative_type: Some("REGULAR".to_owned()),
        };

        let import = normalize_api_sync(
            &boards,
            &[("b2".to_owned(), vec![pin.clone()])],
            &[pin],
            Some("fallback"),
        );

        assert_eq!(import.items.len(), 1);
        assert_eq!(import.collections.len(), 2);
        assert_eq!(import.items[0].identity_key, "pinterest:pin:987654321");
        assert_eq!(
            import.items[0].canonical_url,
            "https://www.pinterest.com/pin/987654321/"
        );
        assert_eq!(import.items[0].owner_name.as_deref(), Some("ada"));
        assert_eq!(import.items[0].hashtags, vec!["lighting", "interiors"]);
        assert_eq!(import.items[0].raw_data["is_private"], true);
        assert_eq!(
            import.items[0].raw_data["media"][0]["url"],
            "https://i.pinimg.com/600x/aa/bb/cc.jpg"
        );
        assert_eq!(
            import.items[0].raw_data["media"][0]["original_url"],
            "https://i.pinimg.com/originals/aa/bb/cc.jpg"
        );
        assert_eq!(import.collections[1].item_keys, vec!["pinterest:pin:987654321"]);
    }
}
