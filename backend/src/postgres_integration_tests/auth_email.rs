use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema, send_http_request,
};
use crate::{
    auth,
    config::{self, DEFAULT_FRONTEND_URL},
    db, email,
    platforms::x::crypto::TokenCipher,
    routes::{AppState, build_app},
};
use axum::{Json, Router, http::StatusCode, routing::post};
use serde_json::json;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
async fn verifies_email_verification_and_resend_flow_on_live_postgres() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_email_tmp_{}", Uuid::new_v4().simple());
    let pool = create_isolated_schema_pool(&database_url, &schema).await;

    let outcome = tokio::spawn({
        let pool = pool.clone();
        async move {
            db::migrate(&pool).await.expect("apply migrations");

            // Spin up a local mock Resend endpoint to capture issued verification URLs.
            let captured_emails: Arc<Mutex<Vec<serde_json::Value>>> =
                Arc::new(Mutex::new(Vec::new()));
            let mock_resend = Router::new().route(
                "/emails",
                post({
                    let captured_emails = captured_emails.clone();
                    move |Json(body): Json<serde_json::Value>| {
                        let captured_emails = captured_emails.clone();
                        async move {
                            captured_emails.lock().unwrap().push(body);
                            (StatusCode::OK, Json(json!({ "id": "re_live_test" })))
                        }
                    }
                }),
            );
            let resend_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind mock Resend listener");
            let resend_addr = resend_listener.local_addr().expect("mock Resend addr");
            let resend_server = tokio::spawn(async move {
                let _ = axum::serve(resend_listener, mock_resend).await;
            });

            let email_sender = email::AppEmailSender::Resend(
                email::ResendEmailSender::new_for_test(
                    config::ResendConfig {
                        api_key: "re_test_key".to_owned(),
                        from: config::DEFAULT_RESEND_FROM_EMAIL.to_owned(),
                        api_base_url: format!("http://{resend_addr}"),
                    },
                    DEFAULT_FRONTEND_URL.to_owned(),
                ),
            );
            let auth_state = auth::build_auth_state_from_parts(
                pool.clone(),
                TEST_AUTH_SECRET.to_owned(),
                false,
                true,
                email_sender,
            );
            let app_state = AppState {
                pool: pool.clone(),
                frontend_url: DEFAULT_FRONTEND_URL.to_owned(),
                auth_cookie_secure: false,
                x_client: None,
                x_cipher: TokenCipher::from_secret(TEST_AUTH_SECRET),
                youtube_client: None,
                ai_search_client: None,
                billing: crate::billing::BillingService::disabled_for_test(),
            };
            let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind test app listener");
            let addr = listener.local_addr().expect("app addr");
            let app_server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            let extract_token = |index: usize| -> String {
                let emails = captured_emails.lock().unwrap();
                let text = emails[index]["text"].as_str().expect("email text body");
                let marker = "http://localhost:3000/verify-email?token=";
                let start = text.find(marker).expect("verify link in email") + marker.len();
                text[start..]
                    .chars()
                    .take_while(|ch| !ch.is_whitespace())
                    .collect()
            };

            // 1. Signup requires verification: 201 Created, no session cookie, 1 email sent.
            let signup_payload = json!({
                "email": "verify-user@example.com",
                "password": "password123",
                "name": "Verify User"
            })
            .to_string();
            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/signup",
                None,
                Some(&signup_payload),
            )
            .await;
            assert_eq!(status, 201);
            assert!(
                !headers.iter().any(|(k, _)| k == "set-cookie"),
                "unverified signup must not issue a session cookie"
            );
            assert_eq!(captured_emails.lock().unwrap().len(), 1);
            let first_token = extract_token(0);

            // 2. Login before verification is rejected with 403.
            let login_payload = json!({
                "email": "verify-user@example.com",
                "password": "password123"
            })
            .to_string();
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/login",
                None,
                Some(&login_payload),
            )
            .await;
            assert_eq!(status, 403);
            assert!(body.contains("email not verified"));

            // 3. Unknown email resend returns generic 200 without sending email.
            let unknown_resend = json!({ "email": "nobody@example.com" }).to_string();
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/resend-verification",
                None,
                Some(&unknown_resend),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(captured_emails.lock().unwrap().len(), 1);

            // 4. Immediate resend for the newly signed-up user hits 429 cooldown.
            let user_resend = json!({ "email": "verify-user@example.com" }).to_string();
            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/resend-verification",
                None,
                Some(&user_resend),
            )
            .await;
            assert_eq!(status, 429);
            assert!(headers.iter().any(|(k, _)| k == "retry-after"));
            assert_eq!(captured_emails.lock().unwrap().len(), 1);

            // 5. After cooldown expires, resend succeeds and rotates the token.
            sqlx::query(
                "UPDATE verifications SET created_at = now() - interval '61 seconds' WHERE identifier = $1",
            )
            .bind("email-verify:verify-user@example.com")
            .execute(&pool)
            .await
            .expect("age verification token");

            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/resend-verification",
                None,
                Some(&user_resend),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(captured_emails.lock().unwrap().len(), 2);
            let second_token = extract_token(1);
            assert_ne!(first_token, second_token);

            // 6. Superseded token is rejected; fresh token verifies & auto-signs-in.
            let (status, _, _) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/auth/verify/{first_token}"),
                None,
                None,
            )
            .await;
            assert_eq!(status, 400);

            let (status, headers, _) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/auth/verify/{second_token}"),
                None,
                None,
            )
            .await;
            assert_eq!(status, 200);
            let session_cookie = headers
                .iter()
                .find(|(k, _)| k == "set-cookie")
                .map(|(_, v)| v.split(';').next().unwrap().to_owned())
                .expect("verify must issue signed session cookie");

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                "/api/v1/auth/session",
                Some(&session_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            // 7. Resend after verification returns generic 200 and sends no further email.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/resend-verification",
                None,
                Some(&user_resend),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(captured_emails.lock().unwrap().len(), 2);

            // 8. Forgot password: unknown email returns generic 200 with no email sent.
            let unknown_forgot = json!({ "email": "nobody@example.com" }).to_string();
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/forgot-password",
                None,
                Some(&unknown_forgot),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(captured_emails.lock().unwrap().len(), 2);

            // 9. Forgot password for verified user sends reset link and enforces cooldown.
            let user_forgot = json!({ "email": "verify-user@example.com" }).to_string();
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/forgot-password",
                None,
                Some(&user_forgot),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(captured_emails.lock().unwrap().len(), 3);

            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/forgot-password",
                None,
                Some(&user_forgot),
            )
            .await;
            assert_eq!(status, 429);
            assert!(headers.iter().any(|(k, _)| k == "retry-after"));
            assert_eq!(captured_emails.lock().unwrap().len(), 3);

            let reset_token: String = {
                let emails = captured_emails.lock().unwrap();
                let text = emails[2]["text"].as_str().expect("reset email text");
                let marker = "http://localhost:3000/reset-password?token=";
                let start = text.find(marker).expect("reset link in email") + marker.len();
                text[start..]
                    .chars()
                    .take_while(|ch| !ch.is_whitespace())
                    .collect()
            };

            // 10. Reset password rejects weak passwords, updates hash, revokes existing sessions,
            // and rejects token reuse.
            let weak_reset = json!({
                "token": reset_token,
                "password": "short"
            })
            .to_string();
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/reset",
                None,
                Some(&weak_reset),
            )
            .await;
            assert_eq!(status, 400);

            let valid_reset = json!({
                "token": reset_token,
                "password": "new-secure-password-456"
            })
            .to_string();
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/reset",
                None,
                Some(&valid_reset),
            )
            .await;
            assert_eq!(status, 200);

            // Reusing the consumed reset token must fail.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/reset",
                None,
                Some(&valid_reset),
            )
            .await;
            assert_eq!(status, 400);

            // Prior session cookie must be revoked after password reset.
            let (status, _, _) = send_http_request(
                addr,
                "GET",
                "/api/v1/auth/session",
                Some(&session_cookie),
                None,
            )
            .await;
            assert_eq!(status, 401);

            // Old password fails; new password succeeds.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/login",
                None,
                Some(&login_payload),
            )
            .await;
            assert_eq!(status, 401);

            let new_login_payload = json!({
                "email": "verify-user@example.com",
                "password": "new-secure-password-456"
            })
            .to_string();
            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/login",
                None,
                Some(&new_login_payload),
            )
            .await;
            assert_eq!(status, 200);
            assert!(headers.iter().any(|(k, _)| k == "set-cookie"));

            app_server.abort();
            resend_server.abort();
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(join_err) = outcome {
        std::panic::resume_unwind(join_err.into_panic());
    }
}
