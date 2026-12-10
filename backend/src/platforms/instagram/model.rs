//! Internal models and parsing helpers for Instagram saved-data exports.

use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use std::collections::HashMap;
use url::Url;

/// Parsed Instagram export contents ready for persistence.
#[derive(Debug)]
pub struct InstagramImport {
    pub items: Vec<SavedItem>,
    pub collections: Vec<Collection>,
    pub discrepancies: Vec<Value>,
}

/// A saved Instagram post with normalized metadata and its original export record.
#[derive(Debug)]
pub struct SavedItem {
    pub identity_key: String,
    pub external_id: Option<String>,
    pub url: String,
    pub canonical_url: String,
    pub caption: Option<String>,
    pub title: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_username: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
    pub raw_data: Value,
}

/// A saved collection and the identities of posts linked to it.
#[derive(Debug)]
pub struct Collection {
    pub name: String,
    pub source_name: String,
    pub collection_type: Option<String>,
    pub privacy: Option<String>,
    pub updated_at_source: Option<DateTime<Utc>>,
    pub raw_data: Value,
    pub item_keys: Vec<String>,
}

/// Finds a labeled value in an Instagram export field list.
fn label_value<'a>(values: &'a [Value], label: &str) -> Option<&'a Value> {
    values
        .iter()
        .find(|value| value.get("label").and_then(Value::as_str) == Some(label))
        .and_then(|value| value.get("value"))
}

/// Reads a non-empty labeled string from an export field list.
fn value_string(values: &[Value], label: &str) -> Option<String> {
    label_value(values, label)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
}

/// Reads a labeled string without trimming its original whitespace.
fn original_value_string(values: &[Value], label: &str) -> Option<String> {
    label_value(values, label)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
}

/// Repairs text that was decoded as Latin-1 or Windows-1252 instead of UTF-8.
fn repair_mojibake(value: &str) -> String {
    let score = |text: &str| {
        text.chars()
            .filter(|character| {
                matches!(
                    character,
                    '\u{0080}'..='\u{009f}' | 'Ã' | 'Â' | 'â' | 'ð' | 'Ð' | 'Ñ' | 'Ä' | 'Å'
                )
            })
            .count()
    };

    let original_score = score(value);
    if original_score == 0 {
        return value.to_owned();
    }

    let latin1_bytes = value
        .chars()
        .map(|character| u8::try_from(u32::from(character)).ok())
        .collect::<Option<Vec<_>>>();
    let windows_1252_bytes = value
        .chars()
        .map(|character| match character {
            '\u{20ac}' => Some(0x80),
            '\u{201a}' => Some(0x82),
            '\u{0192}' => Some(0x83),
            '\u{201e}' => Some(0x84),
            '\u{2026}' => Some(0x85),
            '\u{2020}' => Some(0x86),
            '\u{2021}' => Some(0x87),
            '\u{02c6}' => Some(0x88),
            '\u{2030}' => Some(0x89),
            '\u{0160}' => Some(0x8a),
            '\u{2039}' => Some(0x8b),
            '\u{0152}' => Some(0x8c),
            '\u{017d}' => Some(0x8e),
            '\u{2018}' => Some(0x91),
            '\u{2019}' => Some(0x92),
            '\u{201c}' => Some(0x93),
            '\u{201d}' => Some(0x94),
            '\u{2022}' => Some(0x95),
            '\u{2013}' => Some(0x96),
            '\u{2014}' => Some(0x97),
            '\u{02dc}' => Some(0x98),
            '\u{2122}' => Some(0x99),
            '\u{0161}' => Some(0x9a),
            '\u{203a}' => Some(0x9b),
            '\u{0153}' => Some(0x9c),
            '\u{017e}' => Some(0x9e),
            '\u{0178}' => Some(0x9f),
            character => u8::try_from(u32::from(character)).ok(),
        })
        .collect::<Option<Vec<_>>>();

    [latin1_bytes, windows_1252_bytes]
        .into_iter()
        .flatten()
        .filter_map(|bytes| String::from_utf8(bytes).ok())
        .filter(|candidate| score(candidate) < original_score)
        .min_by_key(|candidate| score(candidate))
        .unwrap_or_else(|| value.to_owned())
}

/// Reads a non-empty caption and repairs recognizable encoding corruption.
fn caption_string(values: &[Value]) -> Option<String> {
    value_string(values, "Caption").map(|caption| repair_mojibake(&caption))
}

/// Returns nested export fields grouped under the specified title.
fn titled_values<'a>(values: &'a [Value], title: &str) -> &'a [Value] {
    values
        .iter()
        .find(|value| value.get("title").and_then(Value::as_str) == Some(title))
        .and_then(|value| value.get("dict"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// Converts a Unix timestamp in seconds to UTC.
fn unix_time(value: Option<&Value>) -> Option<DateTime<Utc>> {
    let seconds = value?.as_i64()?;
    DateTime::from_timestamp(seconds, 0)
}

/// Reads and converts a timestamp from a labeled export field.
fn labeled_timestamp(values: &[Value], label: &str) -> Option<DateTime<Utc>> {
    let value = values
        .iter()
        .find(|value| value.get("label").and_then(Value::as_str) == Some(label))?;
    unix_time(value.get("timestamp_value").or_else(|| value.get("value")))
}

/// Validates an Instagram URL and removes query and fragment components.
fn canonical_url(value: &str) -> Result<String, String> {
    let mut url = Url::parse(value).map_err(|_| format!("Invalid Instagram post URL: {value}"))?;
    if !matches!(url.scheme(), "http" | "https")
        || !matches!(url.host_str(), Some("instagram.com" | "www.instagram.com"))
    {
        return Err(format!("Unsupported Instagram post URL: {value}"));
    }
    url.set_scheme("https")
        .map_err(|_| format!("Invalid Instagram post URL: {value}"))?;
    url.set_host(Some("www.instagram.com"))
        .map_err(|_| format!("Invalid Instagram post URL: {value}"))?;
    url.set_query(None);
    url.set_fragment(None);
    let path = url.path().trim_end_matches('/');
    url.set_path(&format!("{path}/"));
    Ok(url.to_string())
}

/// Builds a stable item identity from an Instagram shortcode or canonical URL.
fn post_identity(url: &str) -> Result<(String, String, Option<String>), String> {
    let canonical = canonical_url(url)?;
    let parsed =
        Url::parse(&canonical).map_err(|_| format!("Invalid Instagram post URL: {url}"))?;
    let segments: Vec<_> = parsed.path_segments().into_iter().flatten().collect();
    let shortcode = segments
        .windows(2)
        .find(|pair| matches!(pair[0], "p" | "reel" | "tv"))
        .map(|pair| pair[1].to_owned());
    let identity = shortcode
        .as_ref()
        .map(|id| format!("instagram:{id}"))
        .unwrap_or_else(|| format!("url:{canonical}"));
    Ok((identity, canonical, shortcode))
}

/// Extracts normalized post fields while retaining its raw source records.
fn saved_item(record: &Value, extra_records: Vec<Value>) -> Result<SavedItem, String> {
    let labels = record
        .get("label_values")
        .and_then(Value::as_array)
        .ok_or_else(|| "Saved post is missing label_values".to_owned())?;
    let url =
        value_string(labels, "URL").ok_or_else(|| "Saved post is missing its URL".to_owned())?;
    let (identity_key, canonical_url, external_id) = post_identity(&url)?;
    let owner = titled_values(labels, "Owner")
        .first()
        .and_then(|entry| entry.get("dict"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let owner_username = value_string(owner, "Username");
    let owner_url = owner_username
        .as_ref()
        .map(|username| format!("https://www.instagram.com/{username}/"))
        .or_else(|| value_string(owner, "URL"));
    let hashtags = titled_values(labels, "Hashtags")
        .iter()
        .filter_map(|entry| entry.get("dict").and_then(Value::as_array))
        .filter_map(|fields| value_string(fields, "Name"))
        .collect();

    Ok(SavedItem {
        identity_key,
        external_id,
        url,
        canonical_url,
        caption: caption_string(labels),
        title: value_string(labels, "Title"),
        hashtags,
        owner_name: value_string(owner, "Name"),
        owner_username,
        owner_url,
        saved_at: unix_time(record.get("timestamp")),
        raw_data: json!({
            "saved_post": record,
            "collection_records": extra_records
        }),
    })
}

/// Strips the duplicated `"Media"` post array from a collection's raw export record so
/// `collections.raw_data` stores only collection-level metadata instead of multi-megabyte post copies.
fn strip_collection_media(record: &Value) -> Value {
    let Some(obj) = record.as_object() else {
        return record.clone();
    };
    let mut trimmed = obj.clone();
    if let Some(labels) = trimmed.get("label_values").and_then(Value::as_array) {
        let filtered: Vec<Value> = labels
            .iter()
            .filter(|entry| entry.get("title").and_then(Value::as_str) != Some("Media"))
            .cloned()
            .collect();
        trimmed.insert("label_values".to_owned(), Value::Array(filtered));
    }
    Value::Object(trimmed)
}

/// Parses the master saved-post and collection JSON values into import models.
pub fn parse(posts: Value, collections: Value) -> Result<InstagramImport, String> {
    let posts = posts
        .as_array()
        .ok_or_else(|| "saved_posts must contain a JSON array".to_owned())?;
    let source_collections = collections
        .as_array()
        .ok_or_else(|| "saved_collections must contain a JSON array".to_owned())?;

    let mut master_items = HashMap::new();
    let mut collection_items: HashMap<String, Vec<Value>> = HashMap::new();
    let mut parsed_collections = Vec::with_capacity(source_collections.len());

    for (index, record) in posts.iter().enumerate() {
        let item = saved_item(record, Vec::new())
            .map_err(|error| format!("saved_posts record {}: {error}", index + 1))?;
        master_items.insert(item.identity_key.clone(), item);
    }

    let mut discrepancies = Vec::new();
    for (index, record) in source_collections.iter().enumerate() {
        let labels = record
            .get("label_values")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                format!(
                    "saved_collections record {} is missing label_values",
                    index + 1
                )
            })?;
        let source_name = original_value_string(labels, "Name")
            .ok_or_else(|| format!("saved_collections record {} is missing its name", index + 1))?;
        let name = source_name.trim().to_owned();
        let member_records = titled_values(labels, "Media");
        let mut item_keys = Vec::new();

        for member in member_records {
            let member_labels = member
                .get("dict")
                .and_then(Value::as_array)
                .ok_or_else(|| format!("Collection {source_name:?} has malformed media"))?;
            let member_url = value_string(member_labels, "URL")
                .ok_or_else(|| format!("Collection {source_name:?} has media without a URL"))?;
            let (identity_key, _, _) = post_identity(&member_url)?;
            if master_items.contains_key(&identity_key) {
                item_keys.push(identity_key.clone());
                collection_items
                    .entry(identity_key)
                    .or_default()
                    .push(member.clone());
            } else {
                discrepancies.push(json!({
                    "collection": source_name,
                    "url": member_url,
                    "reason": "collection_item_not_in_saved_posts"
                }));
            }
        }

        parsed_collections.push(Collection {
            name,
            source_name,
            collection_type: value_string(labels, "Type"),
            privacy: value_string(labels, "Privacy"),
            updated_at_source: labeled_timestamp(labels, "Update time"),
            raw_data: strip_collection_media(record),
            item_keys,
        });
    }

    let items = master_items
        .into_iter()
        .map(|(key, item)| {
            let mut item = item;
            let extra_records = collection_items.remove(&key).unwrap_or_default();
            if !extra_records.is_empty() {
                let mut collection_metadata = Vec::new();
                for member in &extra_records {
                    let member_record = json!({
                        "label_values": member.get("dict").cloned().unwrap_or_default()
                    });
                    if let Ok(member_item) = saved_item(&member_record, Vec::new()) {
                        item.caption = item.caption.or(member_item.caption);
                        item.title = item.title.or(member_item.title);
                        item.owner_name = item.owner_name.or(member_item.owner_name);
                        item.owner_username = item.owner_username.or(member_item.owner_username);
                        item.owner_url = item.owner_url.or(member_item.owner_url);
                        if item.hashtags.is_empty() {
                            item.hashtags = member_item.hashtags;
                        }
                        collection_metadata.push(member.clone());
                    }
                }
                item.raw_data["collection_records"] = json!(collection_metadata);
            }
            item
        })
        .collect();

    Ok(InstagramImport {
        items,
        collections: parsed_collections,
        discrepancies,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_posts_collections_and_discrepancies() {
        let posts = json!([{
            "timestamp": 1700000000,
            "media": [],
            "label_values": [
                {"label": "URL", "value": "https://www.instagram.com/reel/ABC123/?igsh=abc"},
                {"label": "Caption", "value": ""},
                {"label": "Title", "value": ""},
                {"title": "Hashtags", "dict": [
                    {"dict": [{"label": "Name", "value": "rust"}], "title": ""}
                ]},
                {"title": "Owner", "dict": [
                    {"dict": [
                        {"label": "URL", "value": ""},
                        {"label": "Name", "value": "Author"},
                        {"label": "Username", "value": "author"}
                    ], "title": ""}
                ]}
            ]
        }]);
        let collections = json!([{
            "timestamp": 1700000000,
            "media": [],
            "label_values": [
                {"label": "Name", "value": " Recipes "},
                {"label": "Type", "value": "Default"},
                {"label": "Privacy", "value": "Private"},
                {"label": "Update time", "timestamp_value": 1700000001},
                {"title": "Media", "dict": [
                    {"title": "", "dict": [
                        {"label": "URL", "value": "https://instagram.com/p/ABC123/"},
                        {"label": "Caption", "value": "From collection"}
                    ]},
                    {"title": "", "dict": [
                        {"label": "URL", "value": "https://instagram.com/p/MISSING/"}
                    ]}
                ]}
            ]
        }]);

        let parsed = parse(posts, collections).unwrap();
        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.items[0].identity_key, "instagram:ABC123");
        assert_eq!(parsed.items[0].caption.as_deref(), Some("From collection"));
        assert_eq!(
            parsed.items[0].owner_url.as_deref(),
            Some("https://www.instagram.com/author/")
        );
        assert_eq!(parsed.items[0].hashtags, ["rust"]);
        assert_eq!(parsed.collections[0].source_name, " Recipes ");
        assert_eq!(parsed.collections[0].name, "Recipes");
        assert_eq!(parsed.collections[0].item_keys, ["instagram:ABC123"]);
        assert_eq!(
            parsed.collections[0].updated_at_source.unwrap().timestamp(),
            1700000001
        );
        assert_eq!(parsed.discrepancies.len(), 1);
        assert_eq!(
            parsed.items[0].raw_data["collection_records"][0]["dict"][1]["value"],
            "From collection"
        );
        // Collection raw_data should retain collection metadata without duplicating the Media post array.
        let collection_labels = parsed.collections[0].raw_data["label_values"]
            .as_array()
            .unwrap();
        assert!(
            collection_labels
                .iter()
                .all(|entry| entry.get("title").and_then(Value::as_str) != Some("Media"))
        );
        assert!(
            collection_labels
                .iter()
                .any(|entry| entry.get("label").and_then(Value::as_str) == Some("Name"))
        );
    }

    #[test]
    fn rejects_non_array_export_roots() {
        assert!(parse(json!({}), json!([])).is_err());
        assert!(parse(json!([]), json!({})).is_err());
    }

    #[test]
    fn repairs_mojibake_in_caption_without_changing_raw_export_data() {
        let caption =
            "ð\u{9f}\u{9a}\u{80}wanna see what Holo could create? weâ\u{80}\u{99}ll help.";
        let posts = json!([{
            "label_values": [
                {"label": "URL", "value": "https://www.instagram.com/reel/ABC123/"},
                {"label": "Caption", "value": caption}
            ]
        }]);

        let parsed = parse(posts, json!([])).unwrap();

        assert_eq!(
            parsed.items[0].caption.as_deref(),
            Some("🚀wanna see what Holo could create? we’ll help.")
        );
        assert_eq!(
            parsed.items[0].raw_data["saved_post"]["label_values"][1]["value"],
            caption
        );
    }

    #[test]
    fn leaves_valid_utf8_caption_unchanged() {
        assert_eq!(
            repair_mojibake("Café — it’s already UTF-8."),
            "Café — it’s already UTF-8."
        );
    }
}
