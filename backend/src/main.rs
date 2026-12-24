//! HTTP API for importing Instagram & X saves, managing manual collections, and browsing saved posts.

mod account;
mod ai_search;
mod auth;
mod config;
mod db;
mod email;
mod error;
mod logging;
mod platforms;
#[cfg(test)]
mod postgres_integration_tests;
mod repositories;
mod routes;

use ai_search::GeminiSearchClient;
use config::AppConfig;
use platforms::{
    pinterest::{client::PinterestApiClient, oauth as pinterest_oauth},
    x::{client::XApiClient, crypto::TokenCipher, importer as x_importer},
};
use routes::{AppState, build_app};
use std::net::SocketAddr;

#[tokio::main]
/// Loads configuration, connects to PostgreSQL, starts background sync workers, and serves the API.
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let loaded_env_files = config::load_env_files();
    logging::init();

    let config = AppConfig::from_env()?;
    let pool = db::create_pool(&config.database_url).await?;
    tracing::info!("Connected to PostgreSQL database");
    db::migrate_direct(
        &config.database_url,
        config.database_url_unpooled.as_deref(),
    )
    .await?;
    tracing::info!("Applied database migrations");

    let x_cipher = TokenCipher::from_secret(&config.auth_secret);
    let x_client = match config.x_oauth.clone() {
        Some(x_config) => {
            let client = XApiClient::new(x_config)?;
            x_importer::spawn_x_sync_worker(pool.clone(), client.clone(), x_cipher.clone());
            Some(client)
        }
        None => {
            tracing::info!("X OAuth credentials not set; X bookmark sync endpoints disabled");
            None
        }
    };

    let pinterest_client = match config.pinterest_oauth.clone() {
        Some(pinterest_config) => {
            let client = PinterestApiClient::new(pinterest_config)?;
            pinterest_oauth::spawn_pinterest_sync_worker(
                pool.clone(),
                client.clone(),
                x_cipher.clone(),
            );
            Some(client)
        }
        None => {
            tracing::info!(
                "Pinterest OAuth credentials not set; Pinterest API sync endpoints disabled"
            );
            None
        }
    };

    let ai_search_client = match config.gemini.clone() {
        Some(gemini_config) => {
            let client = GeminiSearchClient::new(gemini_config)?;
            tracing::info!(gemini_model = client.model(), "Gemini AI search enabled");
            Some(client)
        }
        None => {
            tracing::info!("GEMINI_API_KEY not set; AI search disabled");
            None
        }
    };

    let auth_state = auth::build_auth_state(pool.clone(), &config)?;
    let email_provider = auth_state.service.email.provider_name();
    let app_state = AppState {
        pool,
        frontend_url: config.frontend_url.clone(),
        auth_cookie_secure: config.auth_cookie_secure,
        x_client: x_client.clone(),
        pinterest_client: pinterest_client.clone(),
        x_cipher,
        ai_search_client: ai_search_client.clone(),
    };
    let app = build_app(app_state, auth_state, config.max_import_body_bytes);

    let address = SocketAddr::from(([0, 0, 0, 0], config.port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(
        %address,
        app_env = %config.app_env,
        env_files = ?loaded_env_files,
        frontend_url = %config.frontend_url,
        max_import_body_mb = config.max_import_body_bytes / (1024 * 1024),
        cookie_secure = config.auth_cookie_secure,
        email_provider,
        email_verification_required = config.auth_require_email_verification,
        x_integration_enabled = x_client.is_some(),
        pinterest_integration_enabled = pinterest_client.is_some(),
        ai_search_enabled = ai_search_client.is_some(),
        "Saves Central backend listening"
    );
    axum::serve(listener, app).await?;
    Ok(())
}
