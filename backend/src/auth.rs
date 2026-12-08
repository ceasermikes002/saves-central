//! `rs-auth` configuration and PostgreSQL-backed authentication state wiring.

use crate::config::AppConfig;
use rs_auth::{
    AuthConfig, AuthService,
    axum::AuthState,
    config::{CookieConfig, EmailConfig},
    email::LogEmailSender,
    postgres::AuthDb,
};
use sqlx::PgPool;

/// Concrete `rs-auth` Axum state backed by PostgreSQL (`AuthDb`) and `LogEmailSender`.
pub type PgAuthState = AuthState<AuthDb, AuthDb, AuthDb, AuthDb, AuthDb, LogEmailSender>;

/// Builds the shared `rs-auth` state using the application's PostgreSQL connection pool.
pub fn build_auth_state(pool: PgPool, config: &AppConfig) -> PgAuthState {
    build_auth_state_from_parts(pool, config.auth_secret.clone(), config.auth_cookie_secure)
}

/// Constructs an `rs-auth` state directly from explicit auth settings (useful in tests).
pub fn build_auth_state_from_parts(
    pool: PgPool,
    secret: String,
    cookie_secure: bool,
) -> PgAuthState {
    let auth_config = AuthConfig {
        secret,
        // Email/password signup signs the user in immediately without requiring SMTP setup.
        email: EmailConfig {
            send_verification_on_signup: false,
            require_verification_to_login: false,
            auto_sign_in_after_signup: true,
            auto_sign_in_after_verification: false,
        },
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
        LogEmailSender,
    );

    AuthState::new(service)
}
