//! Account profile retrieval, display-name and avatar updates, and permanent account deletion.

use crate::repositories::{
    collections::RepoError,
    platform_accounts::{PlatformAccountSummary, list_platform_accounts},
};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use chrono::{DateTime, Utc};
use rs_auth::crypto::hash::verify_password;
use serde::{Deserialize, Deserializer, Serialize};
use sqlx::PgPool;

/// Maximum allowed length (in Unicode scalar values) for a user's display name.
pub const MAX_PROFILE_NAME_LENGTH: usize = 80;

/// Maximum allowed byte length for a serialized Winkfold avatar preference stored in `users.image`.
pub const MAX_PROFILE_IMAGE_LENGTH: usize = 200;

/// Prefix for persisted Winkfold avatar configurations stored in `users.image`.
pub const WINKFOLD_AVATAR_URI_PREFIX: &str = "winkfold:v1?";

const VALID_AVATAR_PACKS: &[&str] = &[
    "doodles", "blocks", "profiles", "bloom", "stamps", "pixels", "blots",
];
const VALID_AVATAR_VARIANTS: &[&str] = &[
    "all", "doodles", "blocks", "profiles", "bloom", "stamps", "pixels", "blots",
];
const VALID_AVATAR_PALETTES: &[&str] = &[
    "sunny",
    "vivid",
    "pastel",
    "editorial",
    "ocean",
    "candy",
    "earth",
    "mono",
    "boring",
];
const VALID_AVATAR_SHAPES: &[&str] = &["auto", "circle", "squircle", "square"];
const MAX_AVATAR_SLUG_LENGTH: usize = 64;

/// Exact confirmation keyword required to permanently delete an account.
pub const DELETE_CONFIRMATION_KEYWORD: &str = "DELETE";

const SESSION_COOKIE_NAME: &str = "rs_auth_session";

/// Deserializes an optional JSON patch field so omitted keys stay `None`, explicit `null`
/// becomes `Some(None)`, and present values become `Some(Some(value))`.
fn deserialize_patch_field<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// Public account profile metadata returned by `GET /api/v1/account` and `PATCH /api/v1/account/profile`.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AccountProfile {
    pub id: i64,
    pub email: String,
    pub name: Option<String>,
    pub image: Option<String>,
    pub email_verified_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Per-platform saved-library counts displayed on the Profile settings screen.
#[derive(Debug, Clone, Serialize)]
pub struct AccountLibraryStats {
    pub instagram_items: i64,
    pub instagram_collections: i64,
    pub x_items: i64,
    pub x_collections: i64,
    pub youtube_items: i64,
    pub youtube_collections: i64,
    pub pinterest_items: i64,
    pub pinterest_collections: i64,
    pub tiktok_items: i64,
    pub tiktok_collections: i64,
    pub x_connected: bool,
    pub x_username: Option<String>,
}

/// Full response body for `GET /api/v1/account`.
#[derive(Debug, Clone, Serialize)]
pub struct AccountOverviewResponse {
    pub user: AccountProfile,
    pub has_password: bool,
    pub stats: AccountLibraryStats,
    pub platform_accounts: Vec<PlatformAccountSummary>,
}

/// Request payload for `PATCH /api/v1/account/profile`.
///
/// Omitted fields are left unchanged; passing `null` clears the corresponding column.
#[derive(Debug, Default, Deserialize)]
pub struct UpdateProfilePayload {
    #[serde(default, deserialize_with = "deserialize_patch_field")]
    pub name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_patch_field")]
    pub image: Option<Option<String>>,
}

/// Response body for `PATCH /api/v1/account/profile`.
#[derive(Debug, Serialize)]
pub struct UpdateProfileResponse {
    pub user: AccountProfile,
}

/// Request payload for `DELETE /api/v1/account`.
#[derive(Debug, Deserialize)]
pub struct DeleteAccountPayload {
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub confirmation: String,
}

/// Response body for `DELETE /api/v1/account`.
#[derive(Debug, Serialize)]
pub struct DeleteAccountResponse {
    pub deleted: bool,
}

/// Domain errors returned by account operations.
#[derive(Debug)]
pub enum AccountError {
    BadRequest(String),
    Unauthorized(String),
    NotFound(String),
    Database(sqlx::Error),
}

impl AccountError {
    pub fn status_code(&self) -> StatusCode {
        match self {
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::Database(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    pub fn client_message(&self) -> &str {
        match self {
            Self::BadRequest(msg) | Self::Unauthorized(msg) | Self::NotFound(msg) => msg,
            Self::Database(_) => "Internal database error",
        }
    }
}

impl From<sqlx::Error> for AccountError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

/// Validates and normalizes an optional display name for profile updates.
pub fn validate_profile_name(raw: Option<&str>) -> Result<Option<String>, AccountError> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    if raw.chars().any(char::is_control) {
        return Err(AccountError::BadRequest(
            "Display name cannot contain control characters.".to_owned(),
        ));
    }
    let cleaned = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        return Ok(None);
    }
    if cleaned.chars().count() > MAX_PROFILE_NAME_LENGTH {
        return Err(AccountError::BadRequest(format!(
            "Display name must be at most {MAX_PROFILE_NAME_LENGTH} characters."
        )));
    }
    Ok(Some(cleaned))
}

/// Loads the signed-in user's profile, password presence flag, and per-platform library counts.
pub async fn get_account_overview(
    pool: &PgPool,
    user_id: i64,
) -> Result<AccountOverviewResponse, AccountError> {
    #[derive(sqlx::FromRow)]
    struct UserRow {
        id: i64,
        email: String,
        name: Option<String>,
        image: Option<String>,
        email_verified_at: Option<DateTime<Utc>>,
        created_at: DateTime<Utc>,
        has_password: bool,
    }

    let user_row = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id,
               email,
               name,
               image,
               email_verified_at,
               created_at,
               (password_hash IS NOT NULL AND password_hash <> '') AS has_password
        FROM users
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AccountError::NotFound("Account not found.".to_owned()))?;

    let (instagram_items, x_items, youtube_items, pinterest_items, tiktok_items): (
        i64,
        i64,
        i64,
        i64,
        i64,
    ) = sqlx::query_as(
        r#"
        SELECT COUNT(*) FILTER (WHERE platform = 'instagram') AS instagram_items,
               COUNT(*) FILTER (WHERE platform = 'x') AS x_items,
               COUNT(*) FILTER (WHERE platform = 'youtube') AS youtube_items,
               COUNT(*) FILTER (WHERE platform = 'pinterest') AS pinterest_items,
               COUNT(*) FILTER (WHERE platform = 'tiktok') AS tiktok_items
        FROM saved_items
        WHERE user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let (
        instagram_collections,
        x_collections,
        youtube_collections,
        pinterest_collections,
        tiktok_collections,
    ): (i64, i64, i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT COUNT(*) FILTER (WHERE platform = 'instagram') AS instagram_collections,
               COUNT(*) FILTER (WHERE platform = 'x') AS x_collections,
               COUNT(*) FILTER (WHERE platform = 'youtube') AS youtube_collections,
               COUNT(*) FILTER (WHERE platform = 'pinterest') AS pinterest_collections,
               COUNT(*) FILTER (WHERE platform = 'tiktok') AS tiktok_collections
        FROM collections
        WHERE user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    // Prefer the Main X connection for legacy top-level stats so users with both Main and Alt
    // connected always get a deterministic primary handle without multi-row query issues.
    let x_connection: Option<(Option<String>,)> = sqlx::query_as(
        r#"
        SELECT pc.external_username
        FROM platform_connections pc
        JOIN platform_accounts pa ON pa.id = pc.platform_account_id
        WHERE pc.user_id = $1 AND pc.platform = 'x'
        ORDER BY (pa.slot = 'main') DESC, pc.created_at ASC
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let platform_accounts = list_platform_accounts(pool, user_id, None)
        .await
        .map_err(|err| match err {
            RepoError::Database(db_err) => AccountError::Database(db_err),
            RepoError::BadRequest(msg) | RepoError::Forbidden(msg) => AccountError::BadRequest(msg),
            RepoError::NotFound(msg) => AccountError::NotFound(msg),
            RepoError::Conflict { message, .. } => AccountError::BadRequest(message),
        })?;

    Ok(AccountOverviewResponse {
        user: AccountProfile {
            id: user_row.id,
            email: user_row.email,
            name: user_row.name,
            image: user_row.image,
            email_verified_at: user_row.email_verified_at,
            created_at: user_row.created_at,
        },
        has_password: user_row.has_password,
        stats: AccountLibraryStats {
            instagram_items,
            instagram_collections,
            x_items,
            x_collections,
            youtube_items,
            youtube_collections,
            pinterest_items,
            pinterest_collections,
            tiktok_items,
            tiktok_collections,
            x_connected: x_connection.is_some(),
            x_username: x_connection.and_then(|(username,)| username),
        },
        platform_accounts,
    })
}

/// Validates and normalizes an optional Winkfold avatar preference for `users.image`.
///
/// Accepts `None` (or blank strings) to reset to the deterministic default avatar, or a
/// `winkfold:v1?<query>` URI whose parameters belong to the supported pack, palette, and
/// shape allowlists. Returns the URI in canonical parameter order (`variant`, `avatar`,
/// `colors`, `shape`) so stored values remain deterministic and safe.
pub fn validate_profile_image(raw: Option<&str>) -> Result<Option<String>, AccountError> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > MAX_PROFILE_IMAGE_LENGTH
        || trimmed
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return Err(AccountError::BadRequest(
            "Invalid avatar selection.".to_owned(),
        ));
    }

    let Some(query) = trimmed.strip_prefix(WINKFOLD_AVATAR_URI_PREFIX) else {
        return Err(AccountError::BadRequest(
            "Avatar selection must use the winkfold:v1 format.".to_owned(),
        ));
    };
    if query.is_empty() {
        return Err(AccountError::BadRequest(
            "Avatar selection must include at least one option.".to_owned(),
        ));
    }

    let mut variant: Option<&str> = None;
    let mut avatar: Option<&str> = None;
    let mut colors: Option<&str> = None;
    let mut shape: Option<&str> = None;

    for pair in query.split('&') {
        let Some((key, value)) = pair.split_once('=') else {
            return Err(AccountError::BadRequest(
                "Invalid avatar selection.".to_owned(),
            ));
        };
        if value.is_empty() {
            return Err(AccountError::BadRequest(
                "Invalid avatar selection.".to_owned(),
            ));
        }
        match key {
            "variant" => {
                if variant.is_some() || !VALID_AVATAR_VARIANTS.contains(&value) {
                    return Err(AccountError::BadRequest(
                        "Invalid avatar pack selection.".to_owned(),
                    ));
                }
                variant = Some(value);
            }
            "avatar" => {
                if avatar.is_some() || !is_valid_avatar_id(value) {
                    return Err(AccountError::BadRequest(
                        "Invalid avatar character selection.".to_owned(),
                    ));
                }
                avatar = Some(value);
            }
            "colors" => {
                if colors.is_some() || !VALID_AVATAR_PALETTES.contains(&value) {
                    return Err(AccountError::BadRequest(
                        "Invalid avatar color palette.".to_owned(),
                    ));
                }
                colors = Some(value);
            }
            "shape" => {
                if shape.is_some() || !VALID_AVATAR_SHAPES.contains(&value) {
                    return Err(AccountError::BadRequest(
                        "Invalid avatar shape.".to_owned(),
                    ));
                }
                shape = Some(value);
            }
            _ => {
                return Err(AccountError::BadRequest(
                    "Invalid avatar selection.".to_owned(),
                ));
            }
        }
    }

    let mut canonical = Vec::with_capacity(4);
    if let Some(value) = variant {
        canonical.push(format!("variant={value}"));
    }
    if let Some(value) = avatar {
        canonical.push(format!("avatar={value}"));
    }
    if let Some(value) = colors {
        canonical.push(format!("colors={value}"));
    }
    if let Some(value) = shape {
        canonical.push(format!("shape={value}"));
    }

    if canonical.is_empty() {
        return Err(AccountError::BadRequest(
            "Avatar selection must include at least one option.".to_owned(),
        ));
    }

    Ok(Some(format!(
        "{WINKFOLD_AVATAR_URI_PREFIX}{}",
        canonical.join("&")
    )))
}

fn is_valid_avatar_id(value: &str) -> bool {
    let Some((pack, slug)) = value.split_once('/') else {
        return false;
    };
    if !VALID_AVATAR_PACKS.contains(&pack) {
        return false;
    }
    if slug.is_empty()
        || slug.len() > MAX_AVATAR_SLUG_LENGTH
        || slug.starts_with('-')
        || slug.ends_with('-')
    {
        return false;
    }
    slug.bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Updates the signed-in user's display name and/or avatar preference and returns the saved profile.
pub async fn update_profile(
    pool: &PgPool,
    user_id: i64,
    payload: &UpdateProfilePayload,
) -> Result<AccountProfile, AccountError> {
    if payload.name.is_none() && payload.image.is_none() {
        return Err(AccountError::BadRequest(
            "Provide a display name or avatar to update.".to_owned(),
        ));
    }

    let (update_name, clean_name) = match &payload.name {
        Some(raw) => (true, validate_profile_name(raw.as_deref())?),
        None => (false, None),
    };
    let (update_image, clean_image) = match &payload.image {
        Some(raw) => (true, validate_profile_image(raw.as_deref())?),
        None => (false, None),
    };

    let updated = sqlx::query_as::<_, AccountProfile>(
        r#"
        UPDATE users
        SET name = CASE WHEN $2 THEN $3 ELSE name END,
            image = CASE WHEN $4 THEN $5 ELSE image END,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, email, name, image, email_verified_at, created_at
        "#,
    )
    .bind(user_id)
    .bind(update_name)
    .bind(&clean_name)
    .bind(update_image)
    .bind(&clean_image)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AccountError::NotFound("Account not found.".to_owned()))?;

    tracing::info!(
        user_id,
        updated_name = update_name,
        updated_image = update_image,
        "Updated account profile"
    );
    Ok(updated)
}

/// Validates the deletion confirmation keyword and current password without mutating data.
///
/// Called before cancelling external billing subscriptions so a mistyped confirmation or wrong
/// password never revokes the user's active subscription.
pub async fn verify_delete_account_credentials(
    pool: &PgPool,
    user_id: i64,
    payload: &DeleteAccountPayload,
) -> Result<(), AccountError> {
    if payload.confirmation.trim() != DELETE_CONFIRMATION_KEYWORD {
        return Err(AccountError::BadRequest(format!(
            "Type {DELETE_CONFIRMATION_KEYWORD} to confirm permanent account deletion."
        )));
    }

    let row: Option<(Option<String>,)> = sqlx::query_as(
        r#"
        SELECT password_hash
        FROM users
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let (password_hash,) =
        row.ok_or_else(|| AccountError::NotFound("Account not found.".to_owned()))?;

    verify_optional_password(user_id, password_hash.as_deref(), payload.password.as_deref())
}

fn verify_optional_password(
    user_id: i64,
    password_hash: Option<&str>,
    supplied: Option<&str>,
) -> Result<(), AccountError> {
    if let Some(hash) = password_hash.filter(|value| !value.is_empty()) {
        let supplied = supplied.unwrap_or("");
        if supplied.is_empty() {
            return Err(AccountError::BadRequest(
                "Enter your current password to delete your account.".to_owned(),
            ));
        }
        let valid = verify_password(supplied, hash).map_err(|error| {
            tracing::error!(user_id, error = %error, "Password verification failed during account deletion");
            AccountError::Unauthorized("Incorrect password.".to_owned())
        })?;
        if !valid {
            return Err(AccountError::Unauthorized(
                "Incorrect password.".to_owned(),
            ));
        }
    }
    Ok(())
}

/// Permanently deletes the signed-in user's account and all associated library, integration,
/// session, and verification records inside a single PostgreSQL transaction.
pub async fn delete_user_account(
    pool: &PgPool,
    user_id: i64,
    payload: &DeleteAccountPayload,
) -> Result<(), AccountError> {
    if payload.confirmation.trim() != DELETE_CONFIRMATION_KEYWORD {
        return Err(AccountError::BadRequest(format!(
            "Type {DELETE_CONFIRMATION_KEYWORD} to confirm permanent account deletion."
        )));
    }

    let mut transaction = pool.begin().await?;

    let row: Option<(String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT email, password_hash
        FROM users
        WHERE id = $1
        FOR UPDATE
        "#,
    )
    .bind(user_id)
    .fetch_optional(&mut *transaction)
    .await?;

    let (email, password_hash) =
        row.ok_or_else(|| AccountError::NotFound("Account not found.".to_owned()))?;

    verify_optional_password(user_id, password_hash.as_deref(), payload.password.as_deref())?;

    // Remove non-FK auth artifacts tied to this user before deleting the user row.
    // All library, session, account, and platform-integration tables cascade from `users(id)`.
    let normalized_email = email.trim().to_ascii_lowercase();
    let verify_identifier = format!("email-verify:{normalized_email}");
    let reset_identifier = format!("password-reset:{normalized_email}");
    sqlx::query("DELETE FROM verifications WHERE identifier = $1 OR identifier = $2")
        .bind(&verify_identifier)
        .bind(&reset_identifier)
        .execute(&mut *transaction)
        .await?;

    sqlx::query("DELETE FROM oauth_states WHERE link_user_id = $1")
        .bind(user_id)
        .execute(&mut *transaction)
        .await?;

    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user_id)
        .execute(&mut *transaction)
        .await?;

    transaction.commit().await?;
    tracing::info!(user_id, "Permanently deleted user account and associated data");
    Ok(())
}

/// Builds `Set-Cookie` and `Cache-Control` headers that expire the `rs_auth_session` cookie.
pub fn clear_session_cookie_headers(cookie_secure: bool) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    let cookie = if cookie_secure {
        format!("{SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure")
    } else {
        format!("{SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")
    };
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        headers.insert(header::SET_COOKIE, value);
    }
    headers
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_profile_names() {
        assert_eq!(validate_profile_name(None).unwrap(), None);
        assert_eq!(validate_profile_name(Some("   ")).unwrap(), None);
        assert_eq!(
            validate_profile_name(Some("  Ada   Lovelace  ")).unwrap(),
            Some("Ada Lovelace".to_owned())
        );
        assert!(validate_profile_name(Some("Ada\nLovelace")).is_err());
        let too_long = "a".repeat(MAX_PROFILE_NAME_LENGTH + 1);
        assert!(validate_profile_name(Some(&too_long)).is_err());
    }

    #[test]
    fn validates_and_canonicalizes_profile_images() {
        assert_eq!(validate_profile_image(None).unwrap(), None);
        assert_eq!(validate_profile_image(Some("   ")).unwrap(), None);
        assert_eq!(
            validate_profile_image(Some(
                "winkfold:v1?shape=circle&colors=vivid&avatar=blocks/zen-bliss&variant=blocks"
            ))
            .unwrap(),
            Some(
                "winkfold:v1?variant=blocks&avatar=blocks/zen-bliss&colors=vivid&shape=circle"
                    .to_owned()
            )
        );
        assert_eq!(
            validate_profile_image(Some("winkfold:v1?avatar=profiles/tabby-cat")).unwrap(),
            Some("winkfold:v1?avatar=profiles/tabby-cat".to_owned())
        );

        // Reject unsupported schemes, unknown params, duplicates, and malformed IDs.
        assert!(validate_profile_image(Some("https://evil.example/a.png")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?foo=bar")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?shape=circle&shape=square")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?avatar=unknown/foo")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?avatar=blocks/Bad_Slug")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?avatar=blocks/-leading")).is_err());
        assert!(validate_profile_image(Some("winkfold:v1?colors=neon")).is_err());
    }

    #[test]
    fn deserializes_patch_payload_tri_state_fields() {
        let name_only: UpdateProfilePayload = serde_json::from_str(r#"{"name":"Ada"}"#).unwrap();
        assert_eq!(name_only.name, Some(Some("Ada".to_owned())));
        assert_eq!(name_only.image, None);

        let clear_image: UpdateProfilePayload = serde_json::from_str(r#"{"image":null}"#).unwrap();
        assert_eq!(clear_image.name, None);
        assert_eq!(clear_image.image, Some(None));

        let both: UpdateProfilePayload = serde_json::from_str(
            r#"{"name":null,"image":"winkfold:v1?avatar=blocks/zen-bliss"}"#,
        )
        .unwrap();
        assert_eq!(both.name, Some(None));
        assert_eq!(
            both.image,
            Some(Some("winkfold:v1?avatar=blocks/zen-bliss".to_owned()))
        );
    }

    #[test]
    fn builds_session_clearing_cookie_header() {
        let secure_headers = clear_session_cookie_headers(true);
        let secure_cookie = secure_headers
            .get(header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .unwrap();
        assert!(secure_cookie.contains("rs_auth_session=;"));
        assert!(secure_cookie.contains("Max-Age=0"));
        assert!(secure_cookie.contains("HttpOnly"));
        assert!(secure_cookie.contains("Secure"));

        let dev_headers = clear_session_cookie_headers(false);
        let dev_cookie = dev_headers
            .get(header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .unwrap();
        assert!(dev_cookie.contains("rs_auth_session=;"));
        assert!(!dev_cookie.contains("Secure"));
    }
}
