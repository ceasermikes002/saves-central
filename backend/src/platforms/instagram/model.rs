use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use std::collections::HashMap;
use url::Url;

#[derive(Debug)]
pub struct InstagramImport {
    pub items: Vec<SavedItem>,
    pub collections: Vec<Collection>,
    pub discrepancies: Vec<Value>,
}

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

fn label_value<'a>(values: &'a [Value], label: &str) -> Option<&'a Value> {
    values
        .iter()
        .find(|value| value.get("label").and_then(Value::as_str) == Some(label))
        .and_then(|value| value.get("value"))
}

fn value_string(values: &[Value], label: &str) -> Option<String> {
    label_value(values, label)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
}

fn original_value_string(values: &[Value], label: &str) -> Option<String> {
    label_value(values, label)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
}

fn titled_values<'a>(values: &'a [Value], title: &str) -> &'a [Value] {
    values
        .iter()
        .find(|value| value.get("title").and_then(Value::as_str) == Some(title))
        .and_then(|value| value.get("dict"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn unix_time(value: Option<&Value>) -> Option<DateTime<Utc>> {
    let seconds = value?.as_i64()?;
    DateTime::from_timestamp(seconds, 0)
}

fn labeled_timestamp(values: &[Value], label: &str) -> Option<DateTime<Utc>> {
    let value = values
        .iter()
        .find(|value| value.get("label").and_then(Value::as_str) == Some(label))?;
    unix_time(value.get("timestamp_value").or_else(|| value.get("value")))
}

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
        caption: value_string(labels, "Caption"),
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
            raw_data: record.clone(),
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
    }

    #[test]
    fn rejects_non_array_export_roots() {
        assert!(parse(json!({}), json!([])).is_err());
        assert!(parse(json!([]), json!({})).is_err());
    }
}
