use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema, send_http_request,
};
use crate::{
    auth,
    billing::BillingService,
    config::{self, DEFAULT_FRONTEND_URL},
    db, email,
    platforms::x::crypto::TokenCipher,
    routes::{AppState, build_app},
};
use serde_json::{Value, json};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires live DATABASE_URL; creates and drops an isolated schema"]
async fn verifies_account_profile_and_deletion_flow() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_acct_{}", Uuid::new_v4().simple());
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
            let app_state = AppState {
                pool: pool.clone(),
                frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                auth_cookie_secure: false,
                x_client: None,
                x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                youtube_client: None,
                ai_search_client: None,
                billing: BillingService::disabled_for_test(),
            };
            let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind test app listener");
            let addr = listener.local_addr().expect("app addr");
            let app_server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            // Sign up user and grab session cookie.
            let signup_body = json!({
                "email": "delete-me@example.com",
                "password": "password-1234",
                "name": "Original Name"
            })
            .to_string();
            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/signup",
                None,
                Some(&signup_body),
            )
            .await;
            assert_eq!(status, 201);
            let cookie = headers
                .iter()
                .find(|(k, _)| k == "set-cookie")
                .expect("session cookie")
                .1
                .split(';')
                .next()
                .unwrap()
                .to_owned();

            // Create a manual collection so we can verify stats & cascade deletion.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=instagram",
                Some(&cookie),
                Some(r#"{"name":"Travel"}"#),
            )
            .await;
            assert_eq!(status, 201);

            // GET /api/v1/account reflects profile & stats.
            let (status, _, body) =
                send_http_request(addr, "GET", "/api/v1/account", Some(&cookie), None).await;
            assert_eq!(status, 200);
            let overview: Value = serde_json::from_str(&body).expect("account JSON");
            assert_eq!(overview["user"]["email"], "delete-me@example.com");
            assert_eq!(overview["user"]["name"], "Original Name");
            assert_eq!(overview["has_password"], true);
            assert_eq!(overview["stats"]["instagram_collections"], 1);

            // PATCH /api/v1/account/profile updates name without altering image.
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                "/api/v1/account/profile",
                Some(&cookie),
                Some(r#"{"name":"  Updated   Name  "}"#),
            )
            .await;
            assert_eq!(status, 200);
            let updated: Value = serde_json::from_str(&body).expect("updated JSON");
            assert_eq!(updated["user"]["name"], "Updated Name");
            assert!(updated["user"]["image"].is_null());

            // PATCH /api/v1/account/profile updates avatar image without altering name.
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                "/api/v1/account/profile",
                Some(&cookie),
                Some(
                    r#"{"image":"winkfold:v1?shape=circle&avatar=blocks/zen-bliss&colors=vivid"}"#,
                ),
            )
            .await;
            assert_eq!(status, 200);
            let updated: Value = serde_json::from_str(&body).expect("updated avatar JSON");
            assert_eq!(updated["user"]["name"], "Updated Name");
            assert_eq!(
                updated["user"]["image"],
                "winkfold:v1?avatar=blocks/zen-bliss&colors=vivid&shape=circle"
            );

            // Reject invalid avatar strings.
            let (status, _, _) = send_http_request(
                addr,
                "PATCH",
                "/api/v1/account/profile",
                Some(&cookie),
                Some(r#"{"image":"https://untrusted.example/avatar.png"}"#),
            )
            .await;
            assert_eq!(status, 400);

            // Clearing image via null resets it back to default without touching name.
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                "/api/v1/account/profile",
                Some(&cookie),
                Some(r#"{"image":null}"#),
            )
            .await;
            assert_eq!(status, 200);
            let cleared: Value = serde_json::from_str(&body).expect("cleared avatar JSON");
            assert_eq!(cleared["user"]["name"], "Updated Name");
            assert!(cleared["user"]["image"].is_null());

            // DELETE /api/v1/account rejects wrong confirmation and wrong password.
            let (status, _, _) = send_http_request(
                addr,
                "DELETE",
                "/api/v1/account",
                Some(&cookie),
                Some(r#"{"password":"password-1234","confirmation":"nope"}"#),
            )
            .await;
            assert_eq!(status, 400);

            let (status, _, _) = send_http_request(
                addr,
                "DELETE",
                "/api/v1/account",
                Some(&cookie),
                Some(r#"{"password":"wrong-password","confirmation":"DELETE"}"#),
            )
            .await;
            assert_eq!(status, 401);

            // Valid DELETE succeeds, clears cookie, and cascades all user rows.
            let (status, headers, body) = send_http_request(
                addr,
                "DELETE",
                "/api/v1/account",
                Some(&cookie),
                Some(r#"{"password":"password-1234","confirmation":"DELETE"}"#),
            )
            .await;
            assert_eq!(status, 200);
            let deleted: Value = serde_json::from_str(&body).expect("delete JSON");
            assert_eq!(deleted["deleted"], true);
            assert!(headers.iter().any(|(k, v)| {
                k == "set-cookie" && v.contains("rs_auth_session=;") && v.contains("Max-Age=0")
            }));

            // Subsequent authenticated request fails with 401 and collections are gone.
            let (status, _, _) =
                send_http_request(addr, "GET", "/api/v1/auth/session", Some(&cookie), None).await;
            assert_eq!(status, 401);

            let remaining_collections: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM collections")
                .fetch_one(&pool)
                .await
                .expect("count collections");
            assert_eq!(remaining_collections, 0);

            app_server.abort();
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(join_err) = outcome {
        std::panic::resume_unwind(join_err.into_panic());
    }
}

#[tokio::test]
#[ignore = "requires live DATABASE_URL; applies migrations to the configured database"]
async fn verifies_real_database_migration() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let database_url_unpooled = std::env::var("DATABASE_URL_UNPOOLED").ok();
    db::migrate_direct(&database_url, database_url_unpooled.as_deref())
        .await
        .expect("apply migrations to real db");

    let pool = db::create_pool(&database_url)
        .await
        .expect("connect to real postgres");
    let user_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&pool)
        .await
        .expect("query users table");
    println!("Real DB verified: migrations applied, {user_count} users present");
    pool.close().await;
}
