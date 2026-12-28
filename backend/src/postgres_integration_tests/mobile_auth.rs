use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema,
    send_http_request_with_headers,
};
use crate::{
    auth,
    config::{self, DEFAULT_FRONTEND_URL, XOAuthConfig},
    db, email,
    platforms::x::{client::XApiClient, crypto::TokenCipher},
    routes::{AppState, build_app},
};
use serde_json::{Value, json};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires live DATABASE_URL; creates and drops an isolated schema"]
async fn verifies_mobile_bearer_auth_and_x_oauth_mobile_redirect() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_mobile_{}", Uuid::new_v4().simple());
    let pool = create_isolated_schema_pool(&database_url, &schema).await;

    let outcome = tokio::spawn({
        let pool = pool.clone();
        async move {
            db::migrate(&pool).await.expect("apply migrations");
            let auth_state = auth::build_auth_state_from_parts(
                pool.clone(),
                TEST_AUTH_SECRET.to_owned(),
                false,
                false,
                email::AppEmailSender::Log {
                    frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                },
            );
            let x_client = XApiClient::new(XOAuthConfig {
                client_id: "test-client-id".to_owned(),
                client_secret: "test-client-secret".to_owned(),
                redirect_uri: "http://localhost:8080/api/v1/integrations/x/callback".to_owned(),
                auto_sync_interval_days: 14,
                manual_sync_cooldown_hours: 24,
                worker_poll_seconds: 21_600,
            })
            .expect("build test XApiClient");

            let app_state = AppState {
                pool: pool.clone(),
                frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                auth_cookie_secure: false,
                x_client: Some(x_client),
                x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                youtube_client: None,
                ai_search_client: None,
                billing: crate::billing::BillingService::disabled_for_test(),
            };
            let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind test listener");
            let addr = listener.local_addr().expect("local addr");
            let server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            // 1. Mobile signup returns a raw session token without requiring cookies.
            let signup_body = json!({
                "email": "mobile-user@example.com",
                "password": "password-1234",
                "name": "Mobile User"
            })
            .to_string();
            let (status, _, body) = send_http_request_with_headers(
                addr,
                "POST",
                "/api/v1/auth/mobile/signup",
                &[],
                Some(&signup_body),
            )
            .await;
            assert_eq!(status, 201);
            let signup_json: Value = serde_json::from_str(&body).expect("signup json");
            let token = signup_json["token"]
                .as_str()
                .expect("mobile signup token")
                .to_owned();
            assert_eq!(signup_json["requires_verification"], false);

            let bearer = format!("Bearer {token}");

            // 2. Session endpoint & protected routes accept the Bearer token.
            let (status, _, body) = send_http_request_with_headers(
                addr,
                "GET",
                "/api/v1/auth/mobile/session",
                &[("Authorization", &bearer)],
                None,
            )
            .await;
            assert_eq!(status, 200);
            let session_json: Value = serde_json::from_str(&body).expect("session json");
            assert_eq!(session_json["user"]["email"], "mobile-user@example.com");

            let (status, _, _) = send_http_request_with_headers(
                addr,
                "POST",
                "/api/v1/collections?platform=instagram",
                &[("Authorization", &bearer)],
                Some(r#"{"name":"Mobile Finds"}"#),
            )
            .await;
            assert_eq!(status, 201);

            // 3. Starting X OAuth with client="mobile" persists mobile redirect target and
            //    cancelling on callback redirects to savescentral://x-callback without cookies.
            let (status, _, body) = send_http_request_with_headers(
                addr,
                "POST",
                "/api/v1/integrations/x/connect",
                &[("Authorization", &bearer)],
                Some(r#"{"client":"mobile","redirect_uri":"savescentral://x-callback"}"#),
            )
            .await;
            assert_eq!(status, 200);
            let connect_json: Value = serde_json::from_str(&body).expect("connect json");
            let authorize_url = url::Url::parse(
                connect_json["authorize_url"]
                    .as_str()
                    .expect("authorize_url"),
            )
            .expect("valid authorize_url");
            let state_param = authorize_url
                .query_pairs()
                .find(|(k, _)| k == "state")
                .map(|(_, v)| v.into_owned())
                .expect("state query param");

            let callback_path = format!(
                "/api/v1/integrations/x/callback?error=access_denied&state={state_param}"
            );
            let (status, headers, _) =
                send_http_request_with_headers(addr, "GET", &callback_path, &[], None).await;
            assert_eq!(status, 303);
            let location = headers
                .iter()
                .find(|(k, _)| k == "location")
                .map(|(_, v)| v.as_str())
                .expect("redirect location");
            assert!(
                location.starts_with("savescentral://x-callback?x_error="),
                "expected mobile deep-link redirect, got {location}"
            );

            // 4. Mobile logout revokes the session token immediately.
            let (status, _, _) = send_http_request_with_headers(
                addr,
                "POST",
                "/api/v1/auth/mobile/logout",
                &[("Authorization", &bearer)],
                None,
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, _) = send_http_request_with_headers(
                addr,
                "GET",
                "/api/v1/account",
                &[("Authorization", &bearer)],
                None,
            )
            .await;
            assert_eq!(status, 401);

            server.abort();
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(err) = outcome {
        std::panic::resume_unwind(err.into_panic());
    }
}
