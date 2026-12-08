//! `rs-auth` configuration, PostgreSQL-backed authentication state, and hardened auth email routes.

use crate::{config::AppConfig, email::AppEmailSender};
use axum::{
    Json,
    extract::State,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use rs_auth::{
    AuthConfig, AuthService,
    axum::AuthState,
    config::{CookieConfig, EmailConfig},
    crypto::token::{generate_token, hash_token},
    email::EmailSender as _,
    events::AuthEvent,
    postgres::AuthDb,
    store::{UserStore as _, VerificationStore as _},
    types::{NewVerification, User},
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};

/// Minimum wait between transactional auth email requests for the same address and action.
pub const EMAIL_ACTION_COOLDOWN_SECONDS: i64 = 60;

const EMAIL_VERIFY_PREFIX: &str = "email-verify:";
const PASSWORD_RESET_PREFIX: &str = "password-reset:";

const GENERIC_RESEND_MESSAGE: &str =
    "If an unverified account exists for that email, a verification link has been sent.";
const GENERIC_FORGOT_PASSWORD_MESSAGE: &str =
    "If an account exists for that email, a password reset link has been sent.";

/// Concrete `rs-auth` Axum state backed by PostgreSQL (`AuthDb`) and [`AppEmailSender`].
pub type PgAuthState = AuthState<AuthDb, AuthDb, AuthDb, AuthDb, AuthDb, AppEmailSender>;

/// Request body for email-addressed auth actions (`resend-verification` and `forgot-password`).
#[derive(Debug, Deserialize)]
pub struct EmailActionRequest {
    pub email: String,
}

#[derive(Debug, Serialize)]
struct EmailActionResponse {
    ok: bool,
    message: &'static str,
}

#[derive(Debug, Serialize)]
struct EmailActionErrorBody {
    error: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_seconds: Option<i64>,
}

#[derive(Clone, Copy)]
enum AuthEmailAction {
    VerifyEmail,
    PasswordReset,
}

impl AuthEmailAction {
    const fn identifier_prefix(self) -> &'static str {
        match self {
            Self::VerifyEmail => EMAIL_VERIFY_PREFIX,
            Self::PasswordReset => PASSWORD_RESET_PREFIX,
        }
    }

    const fn action_name(self) -> &'static str {
        match self {
            Self::VerifyEmail => "resend_verification",
            Self::PasswordReset => "forgot_password",
        }
    }

    const fn success_message(self) -> &'static str {
        match self {
            Self::VerifyEmail => GENERIC_RESEND_MESSAGE,
            Self::PasswordReset => GENERIC_FORGOT_PASSWORD_MESSAGE,
        }
    }

    const fn cooldown_error(self) -> &'static str {
        match self {
            Self::VerifyEmail => "Please wait before requesting another verification email.",
            Self::PasswordReset => "Please wait before requesting another password reset email.",
        }
    }

    const fn delivery_error(self) -> &'static str {
        match self {
            Self::VerifyEmail => {
                "Could not send verification email right now. Please try again shortly."
            }
            Self::PasswordReset => {
                "Could not send password reset email right now. Please try again shortly."
            }
        }
    }

    fn token_ttl(self, config: &AuthConfig) -> Duration {
        match self {
            Self::VerifyEmail => config.verification_ttl,
            Self::PasswordReset => config.reset_ttl,
        }
    }
}

/// Builds the shared `rs-auth` state using runtime configuration and PostgreSQL pool.
pub fn build_auth_state(pool: PgPool, config: &AppConfig) -> Result<PgAuthState, String> {
    let email_sender =
        AppEmailSender::from_config(config.resend.as_ref(), config.frontend_url.clone())?;
    Ok(build_auth_state_from_parts(
        pool,
        config.auth_secret.clone(),
        config.auth_cookie_secure,
        config.auth_require_email_verification,
        email_sender,
    ))
}

/// Constructs an `rs-auth` state directly from explicit auth settings (useful in tests).
pub fn build_auth_state_from_parts(
    pool: PgPool,
    secret: String,
    cookie_secure: bool,
    require_email_verification: bool,
    email_sender: AppEmailSender,
) -> PgAuthState {
    let email_config = if require_email_verification {
        EmailConfig {
            send_verification_on_signup: true,
            require_verification_to_login: true,
            auto_sign_in_after_signup: false,
            auto_sign_in_after_verification: true,
        }
    } else {
        EmailConfig {
            send_verification_on_signup: false,
            require_verification_to_login: false,
            auto_sign_in_after_signup: true,
            auto_sign_in_after_verification: false,
        }
    };

    let auth_config = AuthConfig {
        secret,
        email: email_config,
        cookie: CookieConfig {
            secure: cookie_secure,
            ..CookieConfig::default()
        },
        ..AuthConfig::default()
    };

    let db = AuthDb::new(pool);
    let service = AuthService::new(
        auth_config,
        db.clone(),
        db.clone(),
        db.clone(),
        db.clone(),
        db,
        email_sender,
    );

    AuthState::new(service)
}

/// Re-issues a single-use email verification token for an unverified account and sends it.
pub async fn resend_verification(
    State(state): State<PgAuthState>,
    Json(payload): Json<EmailActionRequest>,
) -> Response {
    dispatch_auth_token_email(&state, &payload.email, AuthEmailAction::VerifyEmail).await
}

/// Issues a single-use password reset token compatible with `rs-auth`'s `POST /api/v1/auth/reset`.
///
/// Enforces email validation, anti-enumeration `200 OK` responses, per-address cooldown rate
/// limiting, and token rollback on delivery failure.
pub async fn forgot_password(
    State(state): State<PgAuthState>,
    Json(payload): Json<EmailActionRequest>,
) -> Response {
    dispatch_auth_token_email(&state, &payload.email, AuthEmailAction::PasswordReset).await
}

async fn dispatch_auth_token_email(
    state: &PgAuthState,
    raw_email: &str,
    action: AuthEmailAction,
) -> Response {
    let email = raw_email.trim().to_ascii_lowercase();
    if !is_valid_email_shape(&email) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Please enter a valid email address.",
            None,
        );
    }

    let action_name = action.action_name();
    let user = match state.service.users.find_by_email(&email).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            tracing::debug!(
                target: "backend::auth",
                action = action_name,
                outcome = "unknown_email",
                "Auth email request skipped"
            );
            return generic_action_ok(action.success_message());
        }
        Err(error) => {
            tracing::error!(
                target: "backend::auth",
                action = action_name,
                error = %error,
                "Failed to look up user for auth email request"
            );
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not process request.",
                None,
            );
        }
    };

    if matches!(action, AuthEmailAction::VerifyEmail) && user.is_verified() {
        tracing::debug!(
            target: "backend::auth",
            action = action_name,
            user_id = user.id,
            outcome = "already_verified",
            "Auth email request skipped"
        );
        return generic_action_ok(action.success_message());
    }

    let identifier = format!("{}{email}", action.identifier_prefix());
    let now = OffsetDateTime::now_utc();

    match state
        .service
        .verifications
        .find_by_identifier(&identifier)
        .await
    {
        Ok(Some(existing)) => {
            let elapsed_seconds = (now - existing.created_at).whole_seconds();
            if (0..EMAIL_ACTION_COOLDOWN_SECONDS).contains(&elapsed_seconds) {
                let retry_after = (EMAIL_ACTION_COOLDOWN_SECONDS - elapsed_seconds).max(1);
                tracing::warn!(
                    target: "backend::auth",
                    action = action_name,
                    user_id = user.id,
                    retry_after_seconds = retry_after,
                    "Auth email request rate-limited"
                );
                return json_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    action.cooldown_error(),
                    Some(retry_after),
                );
            }
        }
        Ok(None) => {}
        Err(error) => {
            tracing::error!(
                target: "backend::auth",
                action = action_name,
                user_id = user.id,
                error = %error,
                "Failed to check existing auth token"
            );
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not process request.",
                None,
            );
        }
    }

    let raw_token = generate_token(state.service.config.token_length);
    let _ = state
        .service
        .verifications
        .delete_by_identifier(&identifier)
        .await;

    let created = match state
        .service
        .verifications
        .create_verification(NewVerification {
            identifier,
            token_hash: hash_token(&raw_token),
            expires_at: now + action.token_ttl(&state.service.config),
        })
        .await
    {
        Ok(record) => record,
        Err(error) => {
            tracing::error!(
                target: "backend::auth",
                action = action_name,
                user_id = user.id,
                error = %error,
                "Failed to persist auth token"
            );
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not process request.",
                None,
            );
        }
    };

    if let Err(error) = send_action_email(state, action, &user, &raw_token).await {
        // Roll back the fresh token so a transient email-provider error does not lock the user
        // into the cooldown window.
        let _ = state
            .service
            .verifications
            .delete_verification(created.id)
            .await;
        tracing::error!(
            target: "backend::auth",
            action = action_name,
            user_id = user.id,
            error = %error,
            "Failed to deliver auth email"
        );
        return json_error(StatusCode::BAD_GATEWAY, action.delivery_error(), None);
    }

    if matches!(action, AuthEmailAction::PasswordReset) {
        state
            .service
            .events
            .emit(AuthEvent::PasswordResetRequested { user_id: user.id })
            .await;
    }

    tracing::info!(
        target: "backend::auth",
        action = action_name,
        user_id = user.id,
        "Auth email dispatched"
    );
    generic_action_ok(action.success_message())
}

async fn send_action_email(
    state: &PgAuthState,
    action: AuthEmailAction,
    user: &User,
    raw_token: &str,
) -> Result<(), rs_auth::error::AuthError> {
    match action {
        AuthEmailAction::VerifyEmail => {
            state
                .service
                .email
                .send_verification_email(user, raw_token)
                .await
        }
        AuthEmailAction::PasswordReset => {
            state
                .service
                .email
                .send_password_reset_email(user, raw_token)
                .await
        }
    }
}

fn generic_action_ok(message: &'static str) -> Response {
    (
        StatusCode::OK,
        Json(EmailActionResponse { ok: true, message }),
    )
        .into_response()
}

fn json_error(
    status: StatusCode,
    error: &'static str,
    retry_after_seconds: Option<i64>,
) -> Response {
    let mut response = (
        status,
        Json(EmailActionErrorBody {
            error,
            retry_after_seconds,
        }),
    )
        .into_response();

    if let Some(seconds) = retry_after_seconds
        && let Ok(value) = HeaderValue::from_str(&seconds.to_string())
    {
        response.headers_mut().insert(header::RETRY_AFTER, value);
    }

    response
}

fn is_valid_email_shape(email: &str) -> bool {
    if email.is_empty() || email.len() > 254 || email.chars().any(char::is_whitespace) {
        return false;
    }
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    !local.is_empty() && !domain.is_empty() && !domain.contains('@') && domain.contains('.')
}

#[cfg(test)]
mod tests {
    use super::is_valid_email_shape;

    #[test]
    fn validates_basic_email_shape() {
        assert!(is_valid_email_shape("alice@example.com"));
        assert!(!is_valid_email_shape(""));
        assert!(!is_valid_email_shape("alice"));
        assert!(!is_valid_email_shape("alice@localhost"));
        assert!(!is_valid_email_shape("a b@example.com"));
        assert!(!is_valid_email_shape("a@b@example.com"));
    }
}
