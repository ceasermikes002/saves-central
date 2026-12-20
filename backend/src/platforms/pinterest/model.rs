//! Parser and normalizer for Pinterest Subject Access Request (SAR) `pins/*.html` exports.
//!
//! Pinterest privacy exports unzip to a `pinterest/` folder containing `pins/0001.html`
//! (and `0002.html`, `0003.html`, … when paginated). Each HTML file lists pin entries inside
//! `<div id="contents">` with deterministic `i.pinimg.com` image hashes, board names, titles,
//! details, Story Pin Media JSON blocks, and timestamps.
//!
//! Privacy invariant: Pinterest exports include an `Ip Address:` field on every pin. This parser
//! explicitly discards `Ip Address` and never stores it in `raw_data` or any database column.

use chrono::{DateTime, NaiveDateTime, Utc};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

/// One uploaded HTML file from `pins/` (e.g. `0001.html`, `0002.html`).
#[derive(Debug, Clone)]
pub struct PinterestUploadedFile {
    pub filename: String,
    pub bytes: Vec<u8>,
}

/// Normalized Pinterest pin ready for upsert into `saved_items`.
#[derive(Debug, Clone)]
pub struct PinterestSavedItem {
    pub identity_key: String,
    pub external_id: String,
    pub url: String,
    pub canonical_url: String,
    pub title: Option<String>,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub owner_name: Option<String>,
    pub owner_url: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
    pub raw_data: Value,
}

/// Normalized Pinterest board ready for upsert into `collections`.
#[derive(Debug, Clone)]
pub struct PinterestBoard {
    pub name: String,
    pub source_name: String,
    pub collection_type: Option<String>,
    pub privacy: Option<String>,
    pub raw_data: Value,
    pub item_keys: Vec<String>,
}

/// Output of parsing one or more Pinterest `pins/*.html` export files.
#[derive(Debug, Clone)]
pub struct PinterestImport {
    pub items: Vec<PinterestSavedItem>,
    pub collections: Vec<PinterestBoard>,
    pub discrepancies: Vec<Value>,
}

#[derive(Debug)]
struct ParsedPinRecord {
    pin_id: String,
    url: String,
    title: Option<String>,
    details: Option<String>,
    alt_text: Option<String>,
    image_hash: Option<String>,
    story_media: Vec<StoryMediaAsset>,
    is_video: bool,
    video_hash: Option<String>,
    board_id: Option<String>,
    board_name: Option<String>,
    username: Option<String>,
    canonical_link: Option<String>,
    created_at: Option<DateTime<Utc>>,
    alive: Option<bool>,
    is_repin: Option<bool>,
    is_private: Option<bool>,
    is_native: Option<bool>,
}

#[derive(Debug, Clone)]
struct StoryMediaAsset {
    kind: &'static str,
    hash: String,
}

/// Parses one or more Pinterest SAR HTML files (`0001.html`, `0002.html`, …) into normalized
/// pins and board collections.
pub fn parse(files: Vec<PinterestUploadedFile>) -> Result<PinterestImport, String> {
    if files.is_empty() {
        return Err(
            "Upload at least one Pinterest pins HTML file (such as 0001.html from the unzipped pins/ folder)."
                .to_owned(),
        );
    }

    let mut discrepancies: Vec<Value> = Vec::new();
    let mut item_order: Vec<String> = Vec::new();
    let mut items_by_id: HashMap<String, PinterestSavedItem> = HashMap::new();
    let mut item_boards: HashMap<String, Vec<String>> = HashMap::new();

    let mut board_order: Vec<String> = Vec::new();
    let mut boards_by_lower: HashMap<String, PinterestBoard> = HashMap::new();
    let mut board_item_sets: HashMap<String, HashSet<String>> = HashMap::new();

    let mut total_pin_anchors = 0usize;

    for file in files {
        let html = decode_html(&file.bytes, &file.filename)?;
        let content_slice = extract_contents_section(&html);
        let parsed_pins = parse_pins_from_html(content_slice, &file.filename, &mut discrepancies)?;
        total_pin_anchors += parsed_pins.len();

        for pin in parsed_pins {
            let identity_key = format!("pinterest:pin:{}", pin.pin_id);

            if let Some(board_name) = pin.board_name.as_deref() {
                let normalized_board = board_name.trim();
                if !normalized_board.is_empty()
                    && !normalized_board.eq_ignore_ascii_case("other")
                {
                    let lower = normalized_board.to_lowercase();
                    let board_entry = boards_by_lower.entry(lower.clone()).or_insert_with(|| {
                        board_order.push(lower.clone());
                        PinterestBoard {
                            name: normalized_board.to_owned(),
                            source_name: normalized_board.to_owned(),
                            collection_type: Some("board".to_owned()),
                            privacy: pin.is_private.map(|private| {
                                if private { "SECRET" } else { "PUBLIC" }.to_owned()
                            }),
                            raw_data: json!({
                                "board_id": pin.board_id,
                                "board_name": normalized_board,
                                "source_file": file.filename,
                            }),
                            item_keys: Vec::new(),
                        }
                    });
                    if board_item_sets
                        .entry(lower)
                        .or_default()
                        .insert(identity_key.clone())
                    {
                        board_entry.item_keys.push(identity_key.clone());
                    }

                    let boards_for_pin = item_boards.entry(pin.pin_id.clone()).or_default();
                    if !boards_for_pin
                        .iter()
                        .any(|existing| existing.eq_ignore_ascii_case(normalized_board))
                    {
                        boards_for_pin.push(normalized_board.to_owned());
                    }
                }
            }

            let candidate = build_saved_item(pin, &identity_key);
            if let Some(existing) = items_by_id.get_mut(&candidate.external_id) {
                merge_saved_item(existing, candidate);
            } else {
                item_order.push(candidate.external_id.clone());
                items_by_id.insert(candidate.external_id.clone(), candidate);
            }
        }
    }

    if total_pin_anchors == 0 {
        return Err(
            "No Pinterest pins were found in the uploaded HTML file(s). Select the HTML file(s) inside your unzipped pinterest/pins/ folder (such as 0001.html)."
                .to_owned(),
        );
    }

    let mut items = Vec::with_capacity(item_order.len());
    for pin_id in item_order {
        if let Some(mut item) = items_by_id.remove(&pin_id) {
            if let Some(boards) = item_boards.remove(&pin_id)
                && let Some(obj) = item.raw_data.as_object_mut()
            {
                obj.insert("boards".to_owned(), json!(boards));
            }
            items.push(item);
        }
    }

    let mut collections = Vec::with_capacity(board_order.len());
    for lower in board_order {
        if let Some(board) = boards_by_lower.remove(&lower) {
            collections.push(board);
        }
    }

    Ok(PinterestImport {
        items,
        collections,
        discrepancies,
    })
}

fn decode_html(bytes: &[u8], filename: &str) -> Result<String, String> {
    let slice = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let text = std::str::from_utf8(slice)
        .map_err(|_| format!("{filename} is not valid UTF-8 HTML."))?;
    if !text.contains("pinterest.com/pin/")
        && !text.contains("Subject Access Request Data")
        && !text.contains("id=\"contents\"")
    {
        return Err(format!(
            "{filename} does not look like a Pinterest pins HTML export. Open the pins/ folder inside your unzipped Pinterest archive and upload 0001.html (and any other numbered HTML files)."
        ));
    }
    Ok(text.to_owned())
}

/// Narrows parsing to `<div id="contents">...` when present so `<style>` and `#toc` are skipped.
fn extract_contents_section(html: &str) -> &str {
    let start = html
        .find("id=\"contents\"")
        .or_else(|| html.find("id='contents'"))
        .unwrap_or(0);
    let after_start = &html[start..];
    if let Some(footer_idx) = after_start
        .find("<div id=\"footer\"")
        .or_else(|| after_start.find("<div id='footer'"))
    {
        &after_start[..footer_idx]
    } else {
        after_start
    }
}

fn parse_pins_from_html(
    contents: &str,
    filename: &str,
    discrepancies: &mut Vec<Value>,
) -> Result<Vec<ParsedPinRecord>, String> {
    const PIN_ANCHOR_PREFIX: &str = "<a href=\"https://www.pinterest.com/pin/";
    let mut positions: Vec<usize> = Vec::new();
    let mut cursor = 0usize;
    while let Some(offset) = contents[cursor..].find(PIN_ANCHOR_PREFIX) {
        let abs = cursor + offset;
        positions.push(abs);
        cursor = abs + PIN_ANCHOR_PREFIX.len();
    }

    let mut records = Vec::with_capacity(positions.len());
    for (idx, &start) in positions.iter().enumerate() {
        let end = positions
            .get(idx + 1)
            .copied()
            .unwrap_or(contents.len());
        let block = &contents[start..end];
        match parse_single_pin_block(block) {
            Some(record) => records.push(record),
            None => {
                discrepancies.push(json!({
                    "type": "invalid_pin_entry",
                    "file": filename,
                    "index": idx + 1,
                    "reason": "Skipped a pin block with an unreadable pin ID.",
                }));
            }
        }
    }

    Ok(records)
}

fn parse_single_pin_block(block: &str) -> Option<ParsedPinRecord> {
    const PREFIX: &str = "<a href=\"https://www.pinterest.com/pin/";
    let after_prefix = block.strip_prefix(PREFIX)?;
    let quote_end = after_prefix.find('"')?;
    let raw_id_segment = &after_prefix[..quote_end];
    let pin_id = raw_id_segment
        .trim_matches('/')
        .split('/')
        .next()
        .unwrap_or("")
        .trim();
    if pin_id.is_empty() || !pin_id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-') {
        return None;
    }

    let url = format!("https://www.pinterest.com/pin/{pin_id}/");
    let body_start = block.find("</a>").map(|i| i + 4).unwrap_or(0);
    let body = &block[body_start..];
    // Trim trailing container close tags on the final pin of the file.
    let body = body.split("</div>").next().unwrap_or(body);

    let mut fields = extract_pin_fields(body);

    let title = fields.remove("Title").and_then(clean_field_value);
    let details = fields.remove("Details").and_then(clean_field_value);
    let alt_text = fields.remove("Alt Text").and_then(clean_field_value);
    let image_hash = fields
        .remove("Image")
        .and_then(clean_field_value)
        .filter(|value| is_valid_pinterest_media_hash(value));
    let video_hash = fields
        .remove("Video")
        .and_then(clean_field_value)
        .filter(|value| is_valid_pinterest_media_hash(value));
    let is_video = fields
        .remove("Is Video")
        .and_then(clean_field_value)
        .map(|value| parse_yes_no(&value))
        .unwrap_or(false)
        || video_hash.is_some();
    let board_id = fields.remove("Board Id").and_then(clean_field_value);
    let board_name = fields.remove("Board Name").and_then(clean_field_value);
    let username = fields.remove("Username").and_then(clean_field_value);
    let canonical_link = fields
        .remove("Canonical Link")
        .and_then(extract_canonical_link);
    let story_media = fields
        .remove("Story Pin Media")
        .map(parse_story_pin_media)
        .unwrap_or_default();
    let created_at = fields
        .remove("Created at")
        .and_then(clean_field_value)
        .and_then(|value| parse_pinterest_timestamp(&value));
    let alive = fields
        .remove("Alive")
        .and_then(clean_field_value)
        .map(|value| parse_yes_no(&value));
    let is_repin = fields
        .remove("Is a repin")
        .and_then(clean_field_value)
        .map(|value| parse_yes_no(&value));
    let is_private = fields
        .remove("Private")
        .and_then(clean_field_value)
        .map(|value| parse_yes_no(&value));
    let is_native = fields
        .remove("Is Native")
        .and_then(clean_field_value)
        .map(|value| parse_yes_no(&value));

    // Explicitly discard `Ip Address` and any other sensitive/unrecognized SAR fields.
    drop(fields);

    Some(ParsedPinRecord {
        pin_id: pin_id.to_owned(),
        url,
        title,
        details,
        alt_text,
        image_hash,
        story_media,
        is_video,
        video_hash,
        board_id,
        board_name,
        username,
        canonical_link,
        created_at,
        alive,
        is_repin,
        is_private,
        is_native,
    })
}

/// Known Pinterest SAR pin field prefixes. Matching against this explicit allow-list keeps
/// multiline values (such as `<pre>[...]</pre>` JSON or descriptions containing colons)
/// intact while cleanly splitting each field.
const KNOWN_FIELD_LABELS: &[&str] = &[
    "Title",
    "Details",
    "Image",
    "Is Native",
    "Board Id",
    "Board Name",
    "Is Video",
    "Ip Address",
    "Username",
    "Alt Text",
    "Canonical Link",
    "Story Pin Media",
    "Video",
    "Created at",
    "Alive",
    "Is a repin",
    "Private",
];

fn extract_pin_fields(body: &str) -> HashMap<&'static str, String> {
    let mut result: HashMap<&'static str, String> = HashMap::new();
    let mut current_label: Option<&'static str> = None;
    let mut current_value = String::new();

    for raw_line in body.lines() {
        let trimmed = raw_line.trim();
        if let Some((label, rest)) = match_known_label(trimmed) {
            if let Some(prev) = current_label.take() {
                result.insert(prev, std::mem::take(&mut current_value));
            }
            current_label = Some(label);
            current_value.push_str(rest);
        } else if current_label.is_some() {
            if !current_value.is_empty() {
                current_value.push('\n');
            }
            current_value.push_str(raw_line);
        }
    }

    if let Some(prev) = current_label {
        result.insert(prev, current_value);
    }

    result
}

fn match_known_label(line: &str) -> Option<(&'static str, &str)> {
    for &label in KNOWN_FIELD_LABELS {
        if let Some(after_label) = line.strip_prefix(label)
            && let Some(rest) = after_label.strip_prefix(':')
        {
            return Some((label, rest.trim_start()));
        }
    }
    None
}

fn clean_field_value(raw: String) -> Option<String> {
    let without_br = strip_trailing_br(&raw);
    let unescaped = decode_html_entities(without_br.trim());
    let cleaned = unescaped.trim();
    if cleaned.is_empty() || cleaned.eq_ignore_ascii_case("no data") {
        None
    } else {
        Some(cleaned.to_owned())
    }
}

fn strip_trailing_br(input: &str) -> &str {
    let mut s = input.trim();
    loop {
        if let Some(stripped) = s.strip_suffix("<br>") {
            s = stripped.trim_end();
        } else if let Some(stripped) = s.strip_suffix("<br/>") {
            s = stripped.trim_end();
        } else if let Some(stripped) = s.strip_suffix("<br />") {
            s = stripped.trim_end();
        } else {
            break;
        }
    }
    s
}

fn extract_canonical_link(raw: String) -> Option<String> {
    let trimmed = strip_trailing_br(&raw).trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("no data") {
        return None;
    }

    let candidate = if let Some(href_pos) = trimmed.find("href=\"") {
        let after = &trimmed[href_pos + 6..];
        after.split('"').next().unwrap_or("")
    } else {
        trimmed
    };

    let unescaped = decode_html_entities(candidate.trim());
    let link = unescaped.trim();
    if link.starts_with("https://") || link.starts_with("http://") {
        Some(link.to_owned())
    } else {
        None
    }
}

fn parse_story_pin_media(raw: String) -> Vec<StoryMediaAsset> {
    let trimmed = strip_trailing_br(&raw).trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("no data") {
        return Vec::new();
    }

    let json_slice = if let Some(start) = trimmed.find("<pre>") {
        let after = &trimmed[start + 5..];
        after.split("</pre>").next().unwrap_or(after)
    } else {
        trimmed
    };

    let unescaped = decode_html_entities(json_slice.trim());
    let Ok(Value::Array(entries)) = serde_json::from_str::<Value>(&unescaped) else {
        return Vec::new();
    };

    let mut assets = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for entry in entries {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        if let Some(hash) = obj.get("image").and_then(Value::as_str) {
            let clean = hash.trim();
            if is_valid_pinterest_media_hash(clean) && seen.insert(format!("image:{clean}")) {
                assets.push(StoryMediaAsset {
                    kind: "photo",
                    hash: clean.to_owned(),
                });
            }
        }
        if let Some(hash) = obj.get("video").and_then(Value::as_str) {
            let clean = hash.trim();
            if is_valid_pinterest_media_hash(clean) && seen.insert(format!("video:{clean}")) {
                assets.push(StoryMediaAsset {
                    kind: "video",
                    hash: clean.to_owned(),
                });
            }
        }
    }
    assets
}

fn is_valid_pinterest_media_hash(value: &str) -> bool {
    value.len() >= 16 && value.len() <= 64 && value.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn build_pinimg_url(hash: &str, size: &str) -> String {
    let lower = hash.to_ascii_lowercase();
    let p1 = &lower[0..2];
    let p2 = &lower[2..4];
    let p3 = &lower[4..6];
    format!("https://i.pinimg.com/{size}/{p1}/{p2}/{p3}/{lower}.jpg")
}

fn parse_yes_no(value: &str) -> bool {
    matches!(value.trim().to_ascii_lowercase().as_str(), "yes" | "true" | "1")
}

fn parse_pinterest_timestamp(value: &str) -> Option<DateTime<Utc>> {
    let trimmed = value.trim();
    if let Ok(naive) = NaiveDateTime::parse_from_str(trimmed, "%Y/%m/%d %H:%M:%S") {
        return Some(DateTime::from_naive_utc_and_offset(naive, Utc));
    }
    if let Ok(parsed) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(parsed.with_timezone(&Utc));
    }
    None
}

fn extract_hashtags(texts: &[Option<&str>]) -> Vec<String> {
    let mut tags = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for text in texts.iter().flatten() {
        for token in text.split_whitespace() {
            if let Some(rest) = token.strip_prefix('#') {
                let tag: String = rest
                    .chars()
                    .take_while(|ch| ch.is_alphanumeric() || *ch == '_')
                    .collect();
                if !tag.is_empty() && seen.insert(tag.to_lowercase()) {
                    tags.push(tag);
                }
            }
        }
    }
    tags
}

fn build_saved_item(pin: ParsedPinRecord, identity_key: &str) -> PinterestSavedItem {
    let caption = match (&pin.details, &pin.alt_text) {
        (Some(details), _) => Some(details.clone()),
        (None, Some(alt)) => Some(alt.clone()),
        (None, None) => None,
    };

    let hashtags = extract_hashtags(&[
        pin.title.as_deref(),
        pin.details.as_deref(),
        pin.alt_text.as_deref(),
    ]);

    let owner_name = pin.username.clone();
    let owner_url = pin
        .username
        .as_deref()
        .map(|handle| format!("https://www.pinterest.com/{handle}/"));

    let mut media: Vec<Value> = Vec::new();
    let mut seen_hashes: HashSet<String> = HashSet::new();

    if let Some(ref hash) = pin.image_hash {
        let lower = hash.to_ascii_lowercase();
        seen_hashes.insert(lower.clone());
        let primary_url = build_pinimg_url(&lower, "736x");
        let original_url = build_pinimg_url(&lower, "originals");
        let media_type = if pin.is_video { "video" } else { "photo" };
        media.push(json!({
            "type": media_type,
            "url": primary_url,
            "preview_image_url": primary_url,
            "original_url": original_url,
            "alt_text": pin.alt_text,
        }));
    }

    for asset in &pin.story_media {
        if asset.kind == "photo" {
            let lower = asset.hash.to_ascii_lowercase();
            if seen_hashes.insert(lower.clone()) {
                let url = build_pinimg_url(&lower, "736x");
                let original_url = build_pinimg_url(&lower, "originals");
                media.push(json!({
                    "type": "photo",
                    "url": url,
                    "preview_image_url": url,
                    "original_url": original_url,
                    "alt_text": pin.alt_text,
                }));
            }
        }
    }

    // External canonical link (ignore raw i.pinimg.com image URLs since we already store media).
    let source_link = pin
        .canonical_link
        .as_deref()
        .filter(|link| !link.starts_with("https://i.pinimg.com/"))
        .map(str::to_owned);

    let raw_data = json!({
        "pin_id": pin.pin_id,
        "board_id": pin.board_id,
        "board_name": pin.board_name,
        "image_hash": pin.image_hash,
        "video_hash": pin.video_hash,
        "is_video": pin.is_video,
        "is_native": pin.is_native,
        "is_repin": pin.is_repin,
        "is_private": pin.is_private.unwrap_or(false),
        "alive": pin.alive.unwrap_or(true),
        "alt_text": pin.alt_text,
        "canonical_link": source_link,
        "media": media,
    });

    PinterestSavedItem {
        identity_key: identity_key.to_owned(),
        external_id: pin.pin_id,
        url: pin.url.clone(),
        canonical_url: pin.url,
        title: pin.title,
        caption,
        hashtags,
        owner_name,
        owner_url,
        saved_at: pin.created_at,
        raw_data,
    }
}

fn merge_saved_item(existing: &mut PinterestSavedItem, incoming: PinterestSavedItem) {
    if existing.title.is_none() {
        existing.title = incoming.title;
    }
    if existing.caption.is_none() {
        existing.caption = incoming.caption;
    }
    if existing.owner_name.is_none() {
        existing.owner_name = incoming.owner_name;
        existing.owner_url = incoming.owner_url;
    }
    for tag in incoming.hashtags {
        if !existing
            .hashtags
            .iter()
            .any(|cur| cur.eq_ignore_ascii_case(&tag))
        {
            existing.hashtags.push(tag);
        }
    }
    if let Some(incoming_ts) = incoming.saved_at {
        let should_replace = existing
            .saved_at
            .map(|current| incoming_ts > current)
            .unwrap_or(true);
        if should_replace {
            existing.saved_at = Some(incoming_ts);
        }
    }
}

/// Decodes common named and numeric HTML entities produced in Pinterest SAR HTML exports.
fn decode_html_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_owned();
    }

    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'&'
            && let Some(rel_end) = input[i + 1..].find(';')
            && rel_end <= 12
        {
            let entity = &input[i + 1..i + 1 + rel_end];
            if let Some(decoded) = decode_entity(entity) {
                out.push_str(&decoded);
                i += rel_end + 2;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn decode_entity(entity: &str) -> Option<String> {
    match entity {
        "amp" => Some("&".to_owned()),
        "lt" => Some("<".to_owned()),
        "gt" => Some(">".to_owned()),
        "quot" => Some("\"".to_owned()),
        "apos" | "#39" | "#x27" => Some("'".to_owned()),
        "nbsp" => Some(" ".to_owned()),
        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
            u32::from_str_radix(&entity[2..], 16)
                .ok()
                .and_then(char::from_u32)
                .map(|ch| ch.to_string())
        }
        _ if entity.starts_with('#') => entity[1..]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|ch| ch.to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_HTML: &str = r#"<!DOCTYPE html>
<html>
<head><title>Subject Access Request Data - Pins</title></head>
<body>
<div id="main-body">
  <div id="contents">
    <h1 id="4okhq">Pins</h1>
        <a href="https://www.pinterest.com/pin/1140677411906691011/">https://www.pinterest.com/pin/1140677411906691011/</a>
        <br>
        Title: Useless Info &amp; Meme <br>
        Details: #meme #ishowspeed <br>
        Image: 48fe0099d8349dcff77030494b7b2503 <br>
        Is Native: Yes <br>
        Board Id: 1140677480560919160 <br>
        Board Name: Memes <br>
        Is Video: No <br>
        Ip Address: 148.252.147.52 <br>
        Username: ceasermikes <br>
        Alt Text: No data <br>
        Canonical Link: <a href="https://beew.studio/">https://beew.studio/</a>
        <br>
        Story Pin Media: <pre>[
  {
    "image": "48fe0099d8349dcff77030494b7b2503"
  },
  {
    "image": "d41ae4a9f379a1d90597a26973be9996"
  }
]</pre> <br>
        Video: No data <br>
        Created at: 2026/08/07 21:16:46 <br>
        Alive: No <br>
        Is a repin: Yes <br>
        Private: Yes
        <br>
        <br>
        <a href="https://www.pinterest.com/pin/1140677411891647709/">https://www.pinterest.com/pin/1140677411891647709/</a>
        <br>
        Title: No data <br>
        Details: No data <br>
        Image: 5b6e93a8765c3ce0f6e0ff48366eb303 <br>
        Is Native: No <br>
        Board Id: No data <br>
        Board Name: No data <br>
        Is Video: Yes <br>
        Ip Address: 81.99.99.224 <br>
        Username: ceasermikes <br>
        Alt Text: Motion preview clip <br>
        Canonical Link: No data
        <br>
        Story Pin Media: No data <br>
        Video: 01c1124bf629741c9695e9774db0c2c1 <br>
        Created at: 2025/12/12 20:32:02 <br>
        Alive: Yes <br>
        Is a repin: No <br>
        Private: No
        <br>
        <br>
  </div>
</div>
<div id="footer"></div>
</body>
</html>"#;

    #[test]
    fn parses_pins_boards_media_status_flags_and_strips_ip_addresses() {
        let parsed = parse(vec![PinterestUploadedFile {
            filename: "0001.html".to_owned(),
            bytes: SAMPLE_HTML.as_bytes().to_vec(),
        }])
        .expect("parse pinterest html");

        assert_eq!(parsed.items.len(), 2);
        assert_eq!(parsed.collections.len(), 1);
        assert_eq!(parsed.collections[0].name, "Memes");
        assert_eq!(
            parsed.collections[0].item_keys,
            vec!["pinterest:pin:1140677411906691011"]
        );

        let first = &parsed.items[0];
        assert_eq!(first.title.as_deref(), Some("Useless Info & Meme"));
        assert_eq!(first.caption.as_deref(), Some("#meme #ishowspeed"));
        assert_eq!(first.hashtags, vec!["meme", "ishowspeed"]);
        assert_eq!(first.owner_name.as_deref(), Some("ceasermikes"));
        assert_eq!(
            first.raw_data["canonical_link"].as_str(),
            Some("https://beew.studio/")
        );
        assert_eq!(first.raw_data["is_private"].as_bool(), Some(true));
        assert_eq!(first.raw_data["alive"].as_bool(), Some(false));

        let media = first.raw_data["media"].as_array().expect("media array");
        assert_eq!(media.len(), 2);
        assert_eq!(
            media[0]["url"].as_str(),
            Some("https://i.pinimg.com/736x/48/fe/00/48fe0099d8349dcff77030494b7b2503.jpg")
        );
        assert_eq!(
            media[1]["url"].as_str(),
            Some("https://i.pinimg.com/736x/d4/1a/e4/d41ae4a9f379a1d90597a26973be9996.jpg")
        );

        // IP addresses must never be persisted in raw_data.
        let serialized = serde_json::to_string(&parsed.items[0].raw_data).unwrap();
        assert!(!serialized.contains("148.252.147.52"));
        assert!(!serialized.to_lowercase().contains("ip_address"));

        let second = &parsed.items[1];
        assert_eq!(second.title, None);
        assert_eq!(second.caption.as_deref(), Some("Motion preview clip"));
        assert_eq!(second.raw_data["is_video"].as_bool(), Some(true));
        assert_eq!(second.raw_data["media"][0]["type"].as_str(), Some("video"));
    }

    #[test]
    fn rejects_non_pinterest_html() {
        let error = parse(vec![PinterestUploadedFile {
            filename: "random.html".to_owned(),
            bytes: b"<html><body><h1>Hello world</h1></body></html>".to_vec(),
        }])
        .expect_err("non-pinterest html should be rejected");

        assert!(error.contains("Pinterest"));
    }
}
