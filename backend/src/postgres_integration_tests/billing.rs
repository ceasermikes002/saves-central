use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema, send_http_request,
    send_http_request_with_headers,
};
use crate::{
    auth,
    billing::BillingService,
    config::{
        self, BillingConfig, DEFAULT_FRONTEND_URL, PolarConfig, RevenueCatConfig,
    },
    db, email,
    platforms::x::crypto::TokenCipher,
    routes::{AppState, build_app},
};
use axum::{Json, Router, extract::Path, http::StatusCode, routing::{delete, get, post}};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64_STANDARD};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

fn sign_polar(secret: &str, id: &str, ts: i64, body: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(id.as_bytes());
    mac.update(b".");
    mac.update(ts.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    format!("v1,{}", BASE64_STANDARD.encode(mac.finalize().into_bytes()))
}

#[tokio::test]
#[ignore = "requires live DATABASE_URL; creates and drops an isolated schema"]
async fn verifies_billing_entitlements_webhooks_sync_and_account_deletion() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_bill_{}", Uuid::new_v4().simple());
    let pool = create_isolated_schema_pool(&database_url, &schema).await;

    let outcome = tokio::spawn({
        let pool = pool.clone();
        async move {
            db::migrate(&pool).await.expect("apply migrations");

            // Mock Polar & RevenueCat upstream HTTP server.
            let revoked_subs: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
            let mock_revoked = revoked_subs.clone();
            let mock_router = Router::new()
                .route(
                    "/v1/checkouts/",
                    post(|| async {
                        (
                            StatusCode::CREATED,
                            Json(json!({
                                "id": "chk_test_123",
                                "url": "https://checkout.polar.sh/chk_test_123"
                            })),
                        )
                    }),
                )
                .route(
                    "/v1/customer-sessions/",
                    post(|| async {
                        (
                            StatusCode::CREATED,
                            Json(json!({
                                "id": "cs_test_123",
                                "customer_portal_url": "https://polar.sh/portal/cs_test_123"
                            })),
                        )
                    }),
                )
                .route(
                    "/v1/customers/external/{external_id}/state",
                    get(|| async {
                        (
                            StatusCode::OK,
                            Json(json!({
                                "id": "cust_polar_live",
                                "active_subscriptions": []
                            })),
                        )
                    }),
                )
                .route(
                    "/v1/subscriptions/{id}",
                    delete(move |Path(id): Path<String>| {
                        let revoked = mock_revoked.clone();
                        async move {
                            revoked.lock().unwrap().push(id);
                            StatusCode::NO_CONTENT
                        }
                    }),
                );

            let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind mock provider server");
            let mock_addr = mock_listener.local_addr().expect("mock addr");
            let mock_server = tokio::spawn(async move {
                let _ = axum::serve(mock_listener, mock_router).await;
            });

            let polar_webhook_secret = "polar_whs_live_test_secret_123456";
            let rc_auth_header = "Bearer rc_live_test_secret";

            let billing_config = BillingConfig {
                free_ai_search_limit: 2,
                pro_ai_search_limit: 5,
                free_manual_collection_limit: 5,
                polar: Some(PolarConfig {
                    access_token: "polar_oat_test".to_owned(),
                    product_id: "prod_pro_monthly".to_owned(),
                    early_adopter_discount_id: Some("disc_early_100".to_owned()),
                    api_base_url: format!("http://{mock_addr}"),
                    use_sandbox: true,
                }),
                polar_webhook_secret: Some(polar_webhook_secret.to_owned()),
                revenuecat: Some(RevenueCatConfig {
                    api_key: None,
                    project_id: None,
                    webhook_auth_header: Some(rc_auth_header.to_owned()),
                    webhook_signing_secret: None,
                    entitlement_id: "pro".to_owned(),
                    api_base_url: format!("http://{mock_addr}"),
                    allow_test_store: false,
                }),
            };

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
                billing: BillingService::new(billing_config).expect("billing service"),
            };
            let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind app server");
            let addr = listener.local_addr().expect("app addr");
            let app_server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            // 1. Sign up a new user (starts on Free plan).
            let signup_body = json!({
                "email": "billing-test@example.com",
                "password": "password-1234",
                "name": "Billing Tester"
            })
            .to_string();
            let (status, headers, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/signup",
                None,
                Some(&signup_body),
            )
            .await;
            assert_eq!(status, 201);
            let signup_json: Value = serde_json::from_str(&body).unwrap();
            let user_id = signup_json["user"]["id"].as_i64().unwrap();
            let cookie = headers
                .iter()
                .find(|(k, _)| k == "set-cookie")
                .unwrap()
                .1
                .split(';')
                .next()
                .unwrap()
                .to_owned();

            // 2. GET /api/v1/billing/status reflects Free tier limits.
            let (status, _, body) =
                send_http_request(addr, "GET", "/api/v1/billing/status", Some(&cookie), None).await;
            assert_eq!(status, 200);
            let status_json: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(status_json["plan"], "free");
            assert_eq!(status_json["is_pro"], false);
            assert_eq!(status_json["price_monthly_cents"], 900);
            assert_eq!(status_json["entitlements"]["manual_collections_limit"], 5);
            assert_eq!(status_json["entitlements"]["mobile_share_enabled"], false);
            assert_eq!(status_json["entitlements"]["mcp_enabled"], false);
            assert_eq!(status_json["entitlements"]["x_oauth_enabled"], true);
            assert_eq!(status_json["entitlements"]["multi_account_enabled"], false);

            // 3. Free user is blocked from POST /api/v1/items with 402 pro_required.
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/items",
                Some(&cookie),
                Some(r#"{"url":"https://www.instagram.com/p/ABC123456/"}"#),
            )
            .await;
            assert_eq!(status, 402);
            let err_json: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(err_json["code"], "pro_required");
            assert_eq!(err_json["feature"], "mobile_share");

            // 4. Free user can create 5 manual collections; 6th returns 402.
            for idx in 1..=5 {
                let payload = json!({ "name": format!("Manual {idx}") }).to_string();
                let (status, _, _) = send_http_request(
                    addr,
                    "POST",
                    "/api/v1/collections?platform=instagram",
                    Some(&cookie),
                    Some(&payload),
                )
                .await;
                assert_eq!(status, 201);
            }
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=instagram",
                Some(&cookie),
                Some(r#"{"name":"Manual 6"}"#),
            )
            .await;
            assert_eq!(status, 402);
            let err_json: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(err_json["code"], "manual_collection_limit_reached");
            assert_eq!(err_json["feature"], "manual_collections");

            // 5. Reject open-redirect checkout URL, accept valid same-origin checkout.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/billing/checkout",
                Some(&cookie),
                Some(r#"{"success_url":"https://evil.example/phish"}"#),
            )
            .await;
            assert_eq!(status, 400);

            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/billing/checkout",
                Some(&cookie),
                Some(r#"{"success_url":"http://localhost:3000/settings?billing=ok"}"#),
            )
            .await;
            assert_eq!(status, 200);
            let chk_json: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(chk_json["checkout_id"], "chk_test_123");
            assert_eq!(chk_json["provider"], "polar");

            // 6. Polar webhook activates Pro subscription & unlocks 6th manual collection + mobile share.
            let polar_payload = json!({
                "type": "subscription.active",
                "data": {
                    "id": "sub_polar_live_1",
                    "status": "active",
                    "product_id": "prod_pro_monthly",
                    "customer_id": "cust_polar_live",
                    "current_period_start": Utc::now().to_rfc3339(),
                    "current_period_end": (Utc::now() + chrono::Duration::days(30)).to_rfc3339(),
                    "cancel_at_period_end": false,
                    "customer": { "id": "cust_polar_live", "external_id": user_id.to_string() }
                }
            })
            .to_string();
            let ts = Utc::now().timestamp();
            let sig = sign_polar(polar_webhook_secret, "wh_evt_1", ts, polar_payload.as_bytes());
            let ts_str = ts.to_string();
            let (status, _, _) = send_http_request_with_headers(
                addr,
                "POST",
                "/api/v1/webhooks/polar",
                &[
                    ("webhook-id", "wh_evt_1"),
                    ("webhook-timestamp", &ts_str),
                    ("webhook-signature", &sig),
                ],
                Some(&polar_payload),
            )
            .await;
            assert_eq!(status, 202);

            let (status, _, body) =
                send_http_request(addr, "GET", "/api/v1/billing/status", Some(&cookie), None).await;
            assert_eq!(status, 200);
            let pro_status: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(pro_status["plan"], "pro");
            assert_eq!(pro_status["is_pro"], true);
            assert_eq!(pro_status["subscription"]["provider"], "polar");
            assert_eq!(pro_status["entitlements"]["manual_collections_limit"], Value::Null);
            assert_eq!(pro_status["entitlements"]["mobile_share_enabled"], true);
            assert_eq!(pro_status["entitlements"]["multi_account_enabled"], true);

            // Active Polar sub triggers 409 already_subscribed on checkout.
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/billing/checkout",
                Some(&cookie),
                Some("{}"),
            )
            .await;
            assert_eq!(status, 409);
            let conflict_json: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(conflict_json["code"], "already_subscribed");

            // 6th manual collection now succeeds!
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=instagram",
                Some(&cookie),
                Some(r#"{"name":"Manual 6"}"#),
            )
            .await;
            assert_eq!(status, 201);

            // 7. Deleting the account revokes the active Polar subscription first.
            let (status, _, _) = send_http_request(
                addr,
                "DELETE",
                "/api/v1/account",
                Some(&cookie),
                Some(r#"{"password":"password-1234","confirmation":"DELETE"}"#),
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(
                revoked_subs.lock().unwrap().as_slice(),
                &["sub_polar_live_1".to_owned()]
            );

            app_server.abort();
            mock_server.abort();
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(join_err) = outcome {
        std::panic::resume_unwind(join_err.into_panic());
    }
}
