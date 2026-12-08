//! Validation, similarity matching, and cursor helpers for Instagram collections.

use chrono::{DateTime, Utc};
use uuid::Uuid;

/// Maximum allowed length (in Unicode scalar values) for a manual collection name.
pub const MAX_COLLECTION_NAME_LENGTH: usize = 80;

/// Normalized names reserved for the synthetic unassigned bucket.
const RESERVED_NORMALIZED_NAMES: &[&str] = &["other", "uncategorized", "unassigned"];

/// Validation failures for creating or renaming a manual collection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CollectionNameError {
    Empty,
    TooLong { max: usize },
    ContainsEmoji,
    Reserved,
    SimilarToExisting { existing_name: String },
}

/// Keyset cursor referencing the last item returned in `saved_at DESC NULLS LAST, id ASC` order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemCursor {
    pub saved_at: Option<DateTime<Utc>>,
    pub id: Uuid,
}

/// Collapses surrounding and consecutive internal whitespace into single ASCII spaces.
pub fn sanitize_display_name(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Validates a new or renamed manual collection name against formatting, emoji,
/// reserved-word, and near-duplicate rules.
///
/// Returns the sanitized display name if valid.
pub fn validate_collection_name(
    raw_name: &str,
    existing_names: &[String],
) -> Result<String, CollectionNameError> {
    let clean = sanitize_display_name(raw_name);
    if clean.is_empty() {
        return Err(CollectionNameError::Empty);
    }
    if clean.chars().count() > MAX_COLLECTION_NAME_LENGTH {
        return Err(CollectionNameError::TooLong {
            max: MAX_COLLECTION_NAME_LENGTH,
        });
    }
    if contains_emoji(&clean) {
        return Err(CollectionNameError::ContainsEmoji);
    }

    let normalized = normalize_for_comparison(&clean);
    if normalized.is_empty() {
        return Err(CollectionNameError::Empty);
    }
    if RESERVED_NORMALIZED_NAMES.contains(&normalized.as_str()) {
        return Err(CollectionNameError::Reserved);
    }

    if let Some(existing) = existing_names
        .iter()
        .find(|existing| names_are_too_similar(&clean, existing))
    {
        return Err(CollectionNameError::SimilarToExisting {
            existing_name: existing.clone(),
        });
    }

    Ok(clean)
}

/// Returns `true` if `text` contains any emoji, pictograph, or emoji-sequence control character.
pub fn contains_emoji(text: &str) -> bool {
    text.chars().any(is_emoji_char)
}

/// Identifies Unicode characters belonging to emoji/pictograph blocks or emoji modifiers/joiners.
fn is_emoji_char(character: char) -> bool {
    let code = u32::from(character);
    matches!(
        code,
        0x200D // Zero Width Joiner
        | 0x20E3 // Combining Enclosing Keycap
        | 0xFE0F // Variation Selector-16 (emoji presentation)
        | 0x231A..=0x231B
        | 0x2328
        | 0x23CF
        | 0x23E9..=0x23F3
        | 0x23F8..=0x23FA
        | 0x2600..=0x26FF // Miscellaneous Symbols
        | 0x2700..=0x27BF // Dingbats
        | 0x2B05..=0x2B07
        | 0x2B1B..=0x2B1C
        | 0x2B50
        | 0x2B55
        | 0x3030
        | 0x303D
        | 0x3297
        | 0x3299
        | 0x1F004
        | 0x1F0CF
        | 0x1F170..=0x1F18F
        | 0x1F191..=0x1F19A
        | 0x1F1E6..=0x1F1FF // Regional Indicator flags
        | 0x1F201..=0x1F251
        | 0x1F300..=0x1F5FF // Misc Symbols and Pictographs (includes skin-tone modifiers)
        | 0x1F600..=0x1F64F // Emoticons
        | 0x1F680..=0x1F6FF // Transport and Map Symbols
        | 0x1F700..=0x1F77F
        | 0x1F780..=0x1F7FF
        | 0x1F800..=0x1F8FF
        | 0x1F900..=0x1F9FF // Supplemental Symbols and Pictographs
        | 0x1FA00..=0x1FA6F
        | 0x1FA70..=0x1FAFF // Symbols and Pictographs Extended-A
        | 0xE0020..=0xE007F // Tag characters (subdivision flags)
    )
}

/// Folds common Latin diacritics to ASCII so accented and plain variants compare equal.
fn fold_latin_char(character: char, out: &mut String) {
    match character {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => out.push('a'),
        'æ' => out.push_str("ae"),
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => out.push('c'),
        'ď' | 'đ' => out.push('d'),
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => out.push('e'),
        'ĝ' | 'ğ' | 'ġ' | 'ģ' => out.push('g'),
        'ĥ' | 'ħ' => out.push('h'),
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' => out.push('i'),
        'ĵ' => out.push('j'),
        'ķ' => out.push('k'),
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => out.push('l'),
        'ñ' | 'ń' | 'ņ' | 'ň' => out.push('n'),
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' => out.push('o'),
        'œ' => out.push_str("oe"),
        'ŕ' | 'ŗ' | 'ř' => out.push('r'),
        'ś' | 'ŝ' | 'ş' | 'š' => out.push('s'),
        'ß' => out.push_str("ss"),
        'ţ' | 'ť' | 'ŧ' => out.push('t'),
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => out.push('u'),
        'ŵ' => out.push('w'),
        'ý' | 'ÿ' | 'ŷ' => out.push('y'),
        'ź' | 'ż' | 'ž' => out.push('z'),
        other => out.push(other),
    }
}

/// Applies lightweight English singularization to a lowercase alphanumeric token.
fn singularize_token(token: &str) -> String {
    let char_count = token.chars().count();
    if char_count < 4 {
        return token.to_owned();
    }
    if token.ends_with("ies") && char_count >= 5 {
        // Avoid mangling words like "movies" -> "movy" (still caught by fuzzy distance if needed).
        if !matches!(token, "movies" | "series" | "species") {
            return format!("{}y", &token[..token.len() - 3]);
        }
    }
    if (token.ends_with("shes")
        || token.ends_with("ches")
        || token.ends_with("xes")
        || token.ends_with("zes"))
        && char_count >= 5
    {
        return token[..token.len() - 2].to_owned();
    }
    if token.ends_with('s')
        && !token.ends_with("ss")
        && !token.ends_with("us")
        && !token.ends_with("is")
    {
        return token[..token.len() - 1].to_owned();
    }
    token.to_owned()
}

/// Normalizes a collection name for duplicate/similarity comparisons.
///
/// Strips emojis (so an existing exported name like `"Food 🍕"` still conflicts with `"Food"`),
/// folds case and diacritics, strips punctuation, and singularizes tokens.
pub fn normalize_for_comparison(name: &str) -> String {
    let mut folded = String::with_capacity(name.len());
    for character in name.chars() {
        if is_emoji_char(character) {
            folded.push(' ');
            continue;
        }
        for lower in character.to_lowercase() {
            if lower.is_alphanumeric() {
                fold_latin_char(lower, &mut folded);
            } else {
                folded.push(' ');
            }
        }
    }

    folded
        .split_whitespace()
        .map(singularize_token)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Computes optimal string alignment (restricted Damerau-Levenshtein) distance between two strings.
fn damerau_levenshtein(a: &str, b: &str) -> usize {
    let left: Vec<char> = a.chars().collect();
    let right: Vec<char> = b.chars().collect();
    let m = left.len();
    let n = right.len();

    if m == 0 {
        return n;
    }
    if n == 0 {
        return m;
    }

    let mut matrix = vec![vec![0usize; n + 1]; m + 1];
    for (i, row) in matrix.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in matrix[0].iter_mut().enumerate() {
        *cell = j;
    }

    for i in 1..=m {
        for j in 1..=n {
            let cost = usize::from(left[i - 1] != right[j - 1]);
            let mut best = (matrix[i - 1][j] + 1)
                .min(matrix[i][j - 1] + 1)
                .min(matrix[i - 1][j - 1] + cost);

            if i > 1
                && j > 1
                && left[i - 1] == right[j - 2]
                && left[i - 2] == right[j - 1]
            {
                best = best.min(matrix[i - 2][j - 2] + 1);
            }
            matrix[i][j] = best;
        }
    }

    matrix[m][n]
}

/// Returns `true` if `candidate` matches or is too close to `existing`.
///
/// Fuzzy distance thresholds are length-guarded so short distinct acronyms (e.g., `"UI"` vs `"UX"`)
/// are permitted while typos and trivial variants of longer names are rejected.
pub fn names_are_too_similar(candidate: &str, existing: &str) -> bool {
    let cand_norm = normalize_for_comparison(candidate);
    let exist_norm = normalize_for_comparison(existing);

    if exist_norm.is_empty() {
        return sanitize_display_name(candidate)
            .eq_ignore_ascii_case(&sanitize_display_name(existing));
    }

    if cand_norm == exist_norm {
        return true;
    }

    let cand_compact: String = cand_norm.chars().filter(|c| !c.is_whitespace()).collect();
    let exist_compact: String = exist_norm.chars().filter(|c| !c.is_whitespace()).collect();

    if cand_compact == exist_compact {
        return true;
    }

    let cand_len = cand_compact.chars().count();
    let exist_len = exist_compact.chars().count();
    let min_len = cand_len.min(exist_len);

    // Avoid false positives on short distinct names like "UI"/"UX" or "AI"/"Art".
    if min_len < 4 {
        return false;
    }

    let max_distance = if min_len >= 7 { 2 } else { 1 };

    if cand_len.abs_diff(exist_len) > max_distance {
        return false;
    }

    damerau_levenshtein(&cand_compact, &exist_compact) <= max_distance
}

/// Escapes SQL `LIKE` / `ILIKE` metacharacters (`\`, `%`, `_`) using `\` as the escape character.
pub fn escape_like_pattern(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            other => escaped.push(other),
        }
    }
    escaped
}

/// Encodes a keyset pagination cursor for `saved_at DESC NULLS LAST, id ASC`.
pub fn encode_cursor(saved_at: Option<DateTime<Utc>>, id: Uuid) -> String {
    match saved_at {
        Some(ts) => format!("{}.{}_{}", ts.timestamp(), ts.timestamp_subsec_nanos(), id),
        None => format!("null_{id}"),
    }
}

/// Decodes a keyset pagination cursor previously produced by [`encode_cursor`].
pub fn decode_cursor(raw: &str) -> Result<ItemCursor, String> {
    let (ts_part, id_part) = raw
        .split_once('_')
        .ok_or_else(|| "Invalid cursor format".to_owned())?;
    let id = Uuid::parse_str(id_part).map_err(|_| "Invalid cursor item ID".to_owned())?;
    let saved_at = if ts_part == "null" {
        None
    } else {
        let (secs_str, nanos_str) = ts_part
            .split_once('.')
            .ok_or_else(|| "Invalid cursor timestamp".to_owned())?;
        let secs: i64 = secs_str
            .parse()
            .map_err(|_| "Invalid cursor timestamp seconds".to_owned())?;
        let nanos: u32 = nanos_str
            .parse()
            .map_err(|_| "Invalid cursor timestamp nanoseconds".to_owned())?;
        let ts = DateTime::from_timestamp(secs, nanos)
            .ok_or_else(|| "Cursor timestamp is out of range".to_owned())?;
        Some(ts)
    };

    Ok(ItemCursor { saved_at, id })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_and_overlong_names() {
        assert_eq!(
            validate_collection_name("   ", &[]),
            Err(CollectionNameError::Empty)
        );
        assert_eq!(
            validate_collection_name("!!!", &[]),
            Err(CollectionNameError::Empty)
        );
        let too_long = "a".repeat(MAX_COLLECTION_NAME_LENGTH + 1);
        assert_eq!(
            validate_collection_name(&too_long, &[]),
            Err(CollectionNameError::TooLong {
                max: MAX_COLLECTION_NAME_LENGTH
            })
        );
    }

    #[test]
    fn rejects_emojis_in_new_collection_names() {
        assert_eq!(
            validate_collection_name("Food 🍕", &[]),
            Err(CollectionNameError::ContainsEmoji)
        );
        assert_eq!(
            validate_collection_name("✨ Inspiration", &[]),
            Err(CollectionNameError::ContainsEmoji)
        );
        assert_eq!(
            validate_collection_name("Travel ✈️", &[]),
            Err(CollectionNameError::ContainsEmoji)
        );
        assert_eq!(
            validate_collection_name("Café & Music", &[]),
            Ok("Café & Music".to_owned())
        );
    }

    #[test]
    fn rejects_reserved_names_case_and_plural_insensitively() {
        for reserved in ["Other", "  other  ", "OTHERS", "Uncategorized", "unassigned"] {
            assert_eq!(
                validate_collection_name(reserved, &[]),
                Err(CollectionNameError::Reserved),
                "expected {reserved:?} to be rejected as reserved"
            );
        }
    }

    #[test]
    fn rejects_exact_normalized_and_near_duplicate_names() {
        let existing = vec![
            "Recipes".to_owned(),
            "Food 🍕".to_owned(),
            "Design Ideas".to_owned(),
            "Travel".to_owned(),
            "Photography".to_owned(),
            "Café".to_owned(),
        ];

        // Case, whitespace, punctuation, diacritics, pluralization, and emoji-stripped matches.
        for (candidate, expected_match) in [
            ("recipes", "Recipes"),
            ("Recipe", "Recipes"),
            ("Recipies", "Recipes"),
            ("Food", "Food 🍕"),
            ("Foods", "Food 🍕"),
            ("DesignIdeas", "Design Ideas"),
            ("Design & Ideas", "Design Ideas"),
            ("Travels", "Travel"),
            ("Travle", "Travel"),
            ("Photograpy", "Photography"),
            ("Cafe", "Café"),
        ] {
            assert_eq!(
                validate_collection_name(candidate, &existing),
                Err(CollectionNameError::SimilarToExisting {
                    existing_name: expected_match.to_owned()
                }),
                "expected {candidate:?} to conflict with {expected_match:?}"
            );
        }
    }

    #[test]
    fn allows_distinct_short_and_multiword_names() {
        let existing = vec![
            "UI".to_owned(),
            "AI".to_owned(),
            "Design".to_owned(),
            "Coding".to_owned(),
        ];

        assert_eq!(
            validate_collection_name("UX", &existing),
            Ok("UX".to_owned())
        );
        assert_eq!(
            validate_collection_name("Art", &existing),
            Ok("Art".to_owned())
        );
        assert_eq!(
            validate_collection_name("Cooking", &existing),
            Ok("Cooking".to_owned())
        );
        assert_eq!(
            validate_collection_name("  Web   Design  ", &existing),
            Ok("Web Design".to_owned())
        );
    }

    #[test]
    fn cursor_round_trips_with_and_without_timestamp() {
        let id = Uuid::new_v4();
        let ts = DateTime::from_timestamp(1_700_000_000, 123_456_789).unwrap();

        let encoded_ts = encode_cursor(Some(ts), id);
        assert_eq!(
            decode_cursor(&encoded_ts).unwrap(),
            ItemCursor {
                saved_at: Some(ts),
                id
            }
        );

        let encoded_null = encode_cursor(None, id);
        assert_eq!(
            decode_cursor(&encoded_null).unwrap(),
            ItemCursor { saved_at: None, id }
        );

        assert!(decode_cursor("invalid").is_err());
        assert!(decode_cursor("abc.123_not-a-uuid").is_err());
    }

    #[test]
    fn escapes_sql_like_wildcards() {
        assert_eq!(escape_like_pattern("100%_test\\a"), r"100\%\_test\\a");
    }
}
