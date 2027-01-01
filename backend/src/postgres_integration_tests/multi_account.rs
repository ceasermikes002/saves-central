use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema, send_http_request,
    send_http_request_with_headers,
};
use crate::{
    auth,
    billing::BillingService,
    config::{self, DEFAULT_FRONTEND_URL},
    db, email, platforms,
    repositories::saved_items::list_ai_search_candidates,
    routes::{AppState, build_app, imports::create_batch_for_platform},
};
use chrono::{Duration, Utc};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::net::SocketAddr;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

async fn signup_and_get_session(
    addr: SocketAddr,
    email: &str,
    name: &str,
) -> (i64, String) {
    let payload = json!({
        "email": email,
        "password": "password-1234",
        "name": name
    })
    .to_string();
    let (status, headers, body) = send_http_request(
        addr,
        "POST",
        "/api/v1/auth/signup",
        None,
        Some(&payload),
    )
    .await;
    assert_eq!(status, 201, "signup failed: {body}");
    let json: Value = serde_json::from_str(&body).expect("signup JSON");
    let user_id = json["user"]["id"].as_i64().expect("user id");
    let cookie = headers
        .iter()
        .find(|(k, _)| k == "set-cookie")
        .expect("session cookie")
        .1
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    (user_id, cookie)
}

async fn grant_subscription(
    pool: &PgPool,
    user_id: i64,
    provider: &str,
    status: &str,
    period_end: Option<chrono::DateTime<Utc>>,
) {
    sqlx::query(
        r#"
        INSERT INTO billing_subscriptions (
            id, user_id, provider, provider_subscription_id, plan, status,
            current_period_start, current_period_end, cancel_at_period_end
        )
        VALUES ($1, $2, $3, $4, 'pro', $5, NOW(), $6, FALSE)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(provider)
    .bind(format!("sub_{provider}_{user_id}_{}", Uuid::new_v4().simple()))
    .bind(status)
    .bind(period_end)
    .execute(pool)
    .await
    .expect("insert billing subscription");
}

async fn send_multipart_request(
    addr: SocketAddr,
    path: &str,
    cookie: &str,
    field_name: &str,
    filename: &str,
    content: &[u8],
) -> (u16, String) {
    let boundary = "----SavesCentralTestBoundary7MA4YWxkTrZu0gW";
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(b"Content-Type: application/json\r\n\r\n");
    body.extend_from_slice(content);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let mut stream = tokio::net::TcpStream::connect(addr)
        .await
        .expect("connect to test server");
    let header = format!(
        "POST {path} HTTP/1.1\r\n\
         Host: localhost\r\n\
         Connection: close\r\n\
         Cookie: {cookie}\r\n\
         Content-Type: multipart/form-data; boundary={boundary}\r\n\
         Content-Length: {}\r\n\r\n",
        body.len()
    );
    stream
        .write_all(header.as_bytes())
        .await
        .expect("write multipart header");
    stream
        .write_all(&body)
        .await
        .expect("write multipart body");

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .await
        .expect("read multipart response");
    let response = String::from_utf8(raw).expect("utf8 multipart response");
    let (head, body_part) = response
        .split_once("\r\n\r\n")
        .expect("http header/body separator");
    let status: u16 = head
        .lines()
        .next()
        .expect("status line")
        .split_whitespace()
        .nth(1)
        .expect("status code")
        .parse()
        .expect("numeric status code");
    (status, body_part.to_owned())
}

#[tokio::test]
#[ignore = "requires live DATABASE_URL; creates and drops an isolated schema"]
async fn verifies_multi_account_billing_isolation_reconciliation_and_expiry_on_live_postgres() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_multi_acct_{}", Uuid::new_v4().simple());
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
                x_cipher: platforms::x::crypto::TokenCipher::from_secret(TEST_AUTH_SECRET),
                youtube_client: None,
                ai_search_client: None,
                billing: BillingService::disabled_for_test(),
            };
            let app = build_app(app_state, auth_state, config::DEFAULT_MAX_IMPORT_BODY_BYTES);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind test listener");
            let addr = listener.local_addr().expect("listener addr");
            let server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            // -----------------------------------------------------------------
            // 1. Billing gate: Free user blocked (402), Paid Pro & Early Adopter allowed (201).
            // -----------------------------------------------------------------
            let (_free_id, free_cookie) =
                signup_and_get_session(addr, "free-multi@example.com", "Free User").await;
            let (pro_id, pro_cookie) =
                signup_and_get_session(addr, "pro-multi@example.com", "Pro User").await;
            let (founder_id, founder_cookie) =
                signup_and_get_session(addr, "founder-multi@example.com", "Founder User").await;

            // Free user gets 402 pro_required (feature: "multi_account").
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/platform-accounts",
                Some(&free_cookie),
                Some(r#"{"platform":"tiktok","label":"@alt"}"#),
            )
            .await;
            assert_eq!(status, 402, "free user must get 402: {body}");
            let free_err: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(free_err["code"], "pro_required");
            assert_eq!(free_err["feature"], "multi_account");

            // Grant Paid Pro (Polar) and Founding / early_adopter subscriptions.
            grant_subscription(
                &pool,
                pro_id,
                "polar",
                "active",
                Some(Utc::now() + Duration::days(30)),
            )
            .await;
            grant_subscription(&pool, founder_id, "early_adopter", "active", None).await;

            // Founding / early_adopter user succeeds (201).
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/platform-accounts",
                Some(&founder_cookie),
                Some(r#"{"platform":"tiktok","label":"Founder Alt"}"#),
            )
            .await;
            assert_eq!(status, 201, "early_adopter must create Alt: {body}");
            let founder_alt: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(founder_alt["slot"], "alt");
            assert_eq!(founder_alt["label"], "Founder Alt");

            // Paid Pro user creates TikTok Alt and Instagram Alt (201).
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/platform-accounts",
                Some(&pro_cookie),
                Some(r#"{"platform":"tiktok","label":"Creator Alt"}"#),
            )
            .await;
            assert_eq!(status, 201, "paid pro must create TikTok Alt: {body}");
            let tiktok_alt_json: Value = serde_json::from_str(&body).unwrap();
            let tiktok_alt_id = Uuid::parse_str(tiktok_alt_json["id"].as_str().unwrap()).unwrap();

            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/platform-accounts",
                Some(&pro_cookie),
                Some(r#"{"platform":"instagram","label":"IG Alt"}"#),
            )
            .await;
            assert_eq!(status, 201, "paid pro must create Instagram Alt: {body}");
            let ig_alt_json: Value = serde_json::from_str(&body).unwrap();
            let ig_alt_id = Uuid::parse_str(ig_alt_json["id"].as_str().unwrap()).unwrap();

            // List TikTok accounts to get Main ID too.
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                "/api/v1/platform-accounts?platform=tiktok",
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let tt_accounts: Value = serde_json::from_str(&body).unwrap();
            let tt_arr = tt_accounts["accounts"].as_array().unwrap();
            assert_eq!(tt_arr.len(), 2);
            let tiktok_main_id = Uuid::parse_str(
                tt_arr
                    .iter()
                    .find(|a| a["slot"] == "main")
                    .unwrap()["id"]
                    .as_str()
                    .unwrap(),
            )
            .unwrap();

            let (status, _, body) = send_http_request(
                addr,
                "GET",
                "/api/v1/platform-accounts?platform=instagram",
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let ig_accounts: Value = serde_json::from_str(&body).unwrap();
            let ig_main_id = Uuid::parse_str(
                ig_accounts["accounts"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|a| a["slot"] == "main")
                    .unwrap()["id"]
                    .as_str()
                    .unwrap(),
            )
            .unwrap();

            // -----------------------------------------------------------------
            // 2. Renaming Main & Alt, rejecting sibling duplicates, rejecting deleting Main.
            // -----------------------------------------------------------------
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                &format!("/api/v1/platform-accounts/{tiktok_main_id}"),
                Some(&pro_cookie),
                Some(r#"{"label":"@personal"}"#),
            )
            .await;
            assert_eq!(status, 200, "rename Main failed: {body}");
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["label"],
                "@personal"
            );

            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                &format!("/api/v1/platform-accounts/{tiktok_alt_id}"),
                Some(&pro_cookie),
                Some(r#"{"label":"@creator"}"#),
            )
            .await;
            assert_eq!(status, 200, "rename Alt failed: {body}");
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["label"],
                "@creator"
            );

            // Duplicate sibling label (case-insensitive) -> 409 Conflict.
            let (status, _, _) = send_http_request(
                addr,
                "PATCH",
                &format!("/api/v1/platform-accounts/{tiktok_alt_id}"),
                Some(&pro_cookie),
                Some(r#"{"label":"@PERSONAL"}"#),
            )
            .await;
            assert_eq!(status, 409, "duplicate sibling label must be rejected");

            // Deleting Main -> 400 Bad Request.
            let (status, _, _) = send_http_request(
                addr,
                "DELETE",
                &format!("/api/v1/platform-accounts/{tiktok_main_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 400, "deleting Main account must be rejected");

            // -----------------------------------------------------------------
            // 3. Complete isolation: exact same TikTok video in Main & Alt, same-named
            //    collections, and cross-account move rejection.
            // -----------------------------------------------------------------
            let tiktok_export = br#"{
              "Likes and Favorites": {
                "Favorite Videos": {
                  "App": 1,
                  "FavoriteVideoList": [
                    { "Date": "2026-12-20 00:59:23", "Link": "https://www.tiktokv.com/share/video/7709277667589164310/" }
                  ]
                }
              }
            }"#;

            let parsed_main_tt = platforms::tiktok::model::parse(vec![
                platforms::tiktok::model::TikTokUploadedFile {
                    filename: "user_data_tiktok.json".to_owned(),
                    bytes: tiktok_export.to_vec(),
                },
            ])
            .expect("parse main TikTok export");
            let tt_main_batch =
                create_batch_for_platform(&pool, pro_id, "tiktok", tiktok_main_id)
                    .await
                    .expect("create main tiktok batch");
            platforms::tiktok::importer::persist(
                &pool,
                pro_id,
                tiktok_main_id,
                tt_main_batch,
                parsed_main_tt,
            )
            .await
            .expect("persist main tiktok export");

            let parsed_alt_tt = platforms::tiktok::model::parse(vec![
                platforms::tiktok::model::TikTokUploadedFile {
                    filename: "user_data_tiktok.json".to_owned(),
                    bytes: tiktok_export.to_vec(),
                },
            ])
            .expect("parse alt TikTok export");
            let tt_alt_batch = create_batch_for_platform(&pool, pro_id, "tiktok", tiktok_alt_id)
                .await
                .expect("create alt tiktok batch");
            platforms::tiktok::importer::persist(
                &pool,
                pro_id,
                tiktok_alt_id,
                tt_alt_batch,
                parsed_alt_tt,
            )
            .await
            .expect("persist alt tiktok export");

            // Verify 2 completely distinct saved_items rows exist with different UUIDs.
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/items?platform=tiktok&account_id={tiktok_main_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let tt_main_items: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(tt_main_items["items"].as_array().unwrap().len(), 1);
            let tt_main_item_id =
                Uuid::parse_str(tt_main_items["items"][0]["id"].as_str().unwrap()).unwrap();
            assert_eq!(tt_main_items["items"][0]["account_slot"], "main");
            assert_eq!(tt_main_items["items"][0]["account_label"], "@personal");

            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/items?platform=tiktok&account_id={tiktok_alt_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let tt_alt_items: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(tt_alt_items["items"].as_array().unwrap().len(), 1);
            let tt_alt_item_id =
                Uuid::parse_str(tt_alt_items["items"][0]["id"].as_str().unwrap()).unwrap();
            assert_eq!(tt_alt_items["items"][0]["account_slot"], "alt");
            assert_eq!(tt_alt_items["items"][0]["account_label"], "@creator");
            assert_ne!(
                tt_main_item_id, tt_alt_item_id,
                "identical TikTok video in Main and Alt must be 2 separate items"
            );

            // Same-named manual collections ("Recipes") coexist cleanly in Main and Alt.
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=tiktok",
                Some(&pro_cookie),
                Some(
                    &json!({ "name": "Recipes", "account_id": tiktok_main_id }).to_string(),
                ),
            )
            .await;
            assert_eq!(status, 201, "create Recipes in Main failed: {body}");
            let main_recipes: Value = serde_json::from_str(&body).unwrap();
            let main_recipes_id = main_recipes["id"].as_str().unwrap().to_owned();
            assert_eq!(
                main_recipes["platform_account_id"],
                tiktok_main_id.to_string()
            );

            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=tiktok",
                Some(&pro_cookie),
                Some(
                    &json!({ "name": "Recipes", "account_id": tiktok_alt_id }).to_string(),
                ),
            )
            .await;
            assert_eq!(status, 201, "create Recipes in Alt failed: {body}");
            let alt_recipes: Value = serde_json::from_str(&body).unwrap();
            let alt_recipes_id = alt_recipes["id"].as_str().unwrap().to_owned();
            assert_eq!(
                alt_recipes["platform_account_id"],
                tiktok_alt_id.to_string()
            );
            assert_ne!(main_recipes_id, alt_recipes_id);

            // Cross-account move: moving Main TikTok item into Alt "Recipes" MUST be rejected!
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                &format!(
                    "/api/v1/collections/{alt_recipes_id}/items?platform=tiktok&account_id={tiktok_alt_id}"
                ),
                Some(&pro_cookie),
                Some(&json!({ "item_ids": [tt_main_item_id] }).to_string()),
            )
            .await;
            assert_eq!(
                status, 404,
                "moving a Main item into an Alt collection must be rejected"
            );

            // Same-account move into Alt "Recipes" succeeds, and accessing Alt's collection via
            // Main's account_id is rejected with 404.
            let (status, _, _) = send_http_request(
                addr,
                "POST",
                &format!(
                    "/api/v1/collections/{alt_recipes_id}/items?platform=tiktok&account_id={tiktok_alt_id}"
                ),
                Some(&pro_cookie),
                Some(&json!({ "item_ids": [tt_alt_item_id] }).to_string()),
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                &format!(
                    "/api/v1/collections/{alt_recipes_id}/items?platform=tiktok&account_id={tiktok_main_id}"
                ),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(
                status, 404,
                "reading an Alt collection under Main account_id must return 404"
            );

            // -----------------------------------------------------------------
            // 4. Instagram reconciliation isolation: uploading a different Instagram export to
            //    Alt does NOT prune or demote Main's imported collections.
            // -----------------------------------------------------------------
            let ig_main_posts = json!([
                {
                    "timestamp": 1700000100,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/IG_MAIN_1/"},
                        {"label": "Caption", "value": "Main account minimalist architecture"}
                    ]
                }
            ]);
            let ig_main_cols = json!([
                {
                    "timestamp": 1700000100,
                    "label_values": [
                        {"label": "Name", "value": "Main Architecture"},
                        {"title": "Media", "dict": [
                            {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/IG_MAIN_1/"}]}
                        ]}
                    ]
                }
            ]);
            let parsed_ig_main = platforms::instagram::model::parse(ig_main_posts, ig_main_cols)
                .expect("parse ig main");
            let ig_main_batch = create_batch_for_platform(&pool, pro_id, "instagram", ig_main_id)
                .await
                .expect("create ig main batch");
            platforms::instagram::importer::persist(
                &pool,
                pro_id,
                ig_main_id,
                ig_main_batch,
                parsed_ig_main,
            )
            .await
            .expect("persist ig main");

            // Now upload a completely disjoint Instagram export to Alt.
            let ig_alt_posts = json!([
                {
                    "timestamp": 1700000200,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/IG_ALT_1/"},
                        {"label": "Caption", "value": "Alt account secret ramen spots"}
                    ]
                }
            ]);
            let ig_alt_cols = json!([
                {
                    "timestamp": 1700000200,
                    "label_values": [
                        {"label": "Name", "value": "Alt Ramen"},
                        {"title": "Media", "dict": [
                            {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/IG_ALT_1/"}]}
                        ]}
                    ]
                }
            ]);
            let parsed_ig_alt = platforms::instagram::model::parse(ig_alt_posts, ig_alt_cols)
                .expect("parse ig alt");
            let ig_alt_batch = create_batch_for_platform(&pool, pro_id, "instagram", ig_alt_id)
                .await
                .expect("create ig alt batch");
            platforms::instagram::importer::persist(
                &pool,
                pro_id,
                ig_alt_id,
                ig_alt_batch,
                parsed_ig_alt,
            )
            .await
            .expect("persist ig alt");

            // Main's "Main Architecture" imported collection must remain intact & source='import'.
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/collections?platform=instagram&account_id={ig_main_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let ig_main_list: Value = serde_json::from_str(&body).unwrap();
            let ig_main_arr = ig_main_list.as_array().unwrap();
            assert_eq!(ig_main_arr.len(), 1);
            assert_eq!(ig_main_arr[0]["name"], "Main Architecture");
            assert_eq!(ig_main_arr[0]["source"], "import");
            assert_eq!(ig_main_arr[0]["imported_item_count"], 1);

            // Alt only sees "Alt Ramen".
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/collections?platform=instagram&account_id={ig_alt_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let ig_alt_list: Value = serde_json::from_str(&body).unwrap();
            let ig_alt_arr = ig_alt_list.as_array().unwrap();
            assert_eq!(ig_alt_arr.len(), 1);
            assert_eq!(ig_alt_arr[0]["name"], "Alt Ramen");
            assert_eq!(ig_alt_arr[0]["source"], "import");

            // -----------------------------------------------------------------
            // 5. All Saves (`GET /api/v1/items`) & AI search candidate queries strictly isolate
            //    `account_slot=main` vs `account_slot=alt` with zero cross-leakage.
            // -----------------------------------------------------------------
            // Default `GET /api/v1/items` (defaults to main): 1 IG Main + 1 TikTok Main = 2 items.
            let (status, _, body) =
                send_http_request(addr, "GET", "/api/v1/items", Some(&pro_cookie), None).await;
            assert_eq!(status, 200);
            let default_all: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(default_all["counts"]["total"], 2);
            assert_eq!(default_all["counts"]["instagram"], 1);
            assert_eq!(default_all["counts"]["tiktok"], 1);
            let main_items_arr = default_all["items"].as_array().unwrap();
            assert_eq!(main_items_arr.len(), 2);
            assert!(main_items_arr.iter().all(|it| it["account_slot"] == "main"));

            // Explicit `account_slot=alt`: 1 IG Alt + 1 TikTok Alt = 2 items, zero Main leakage.
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                "/api/v1/items?account_slot=alt",
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let alt_all: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(alt_all["counts"]["total"], 2);
            assert_eq!(alt_all["counts"]["instagram"], 1);
            assert_eq!(alt_all["counts"]["tiktok"], 1);
            let alt_items_arr = alt_all["items"].as_array().unwrap();
            assert_eq!(alt_items_arr.len(), 2);
            assert!(alt_items_arr.iter().all(|it| it["account_slot"] == "alt"));
            assert!(
                alt_items_arr
                    .iter()
                    .any(|it| it["external_id"] == "IG_ALT_1")
            );
            assert!(
                alt_items_arr
                    .iter()
                    .all(|it| it["external_id"] != "IG_MAIN_1")
            );

            // Platform mismatch with account_id -> 400 Bad Request.
            let (status, _, _) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/items?platform=instagram&account_id={tiktok_alt_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 400);

            // AI search candidate isolation: main vs alt vs concrete account_id.
            let (main_candidates, main_total) = list_ai_search_candidates(
                &pool,
                pro_id,
                None,
                None,
                "main",
                &["ramen".to_owned()],
                50,
            )
            .await
            .unwrap_or_else(|_| panic!("main AI candidates failed"));
            assert_eq!(main_total, 2);
            assert_eq!(main_candidates.len(), 2);
            assert!(main_candidates.iter().all(|c| {
                c.caption
                    .as_deref()
                    .is_none_or(|cap| !cap.contains("Alt account"))
            }));

            let (alt_candidates, alt_total) = list_ai_search_candidates(
                &pool,
                pro_id,
                None,
                None,
                "alt",
                &["architecture".to_owned()],
                50,
            )
            .await
            .unwrap_or_else(|_| panic!("alt AI candidates failed"));
            assert_eq!(alt_total, 2);
            assert_eq!(alt_candidates.len(), 2);
            assert!(alt_candidates.iter().all(|c| {
                c.caption
                    .as_deref()
                    .is_none_or(|cap| !cap.contains("Main account"))
            }));

            let (ig_alt_candidates, ig_alt_total) = list_ai_search_candidates(
                &pool,
                pro_id,
                Some("instagram"),
                Some(ig_alt_id),
                "main", // account_id must take precedence
                &["ramen".to_owned()],
                50,
            )
            .await
            .unwrap_or_else(|_| panic!("ig alt AI candidates failed"));
            assert_eq!(ig_alt_total, 1);
            assert_eq!(ig_alt_candidates.len(), 1);
            assert_eq!(
                ig_alt_candidates[0].caption.as_deref(),
                Some("Alt account secret ramen spots")
            );

            // -----------------------------------------------------------------
            // 6. Expired Pro behavior: existing Alt remains readable, renameable, and deletable,
            //    while importing or creating/mutating collections in Alt returns 402 pro_required.
            // -----------------------------------------------------------------
            sqlx::query(
                "UPDATE billing_subscriptions SET status = 'expired', current_period_end = NOW() - INTERVAL '1 day' WHERE user_id = $1",
            )
            .bind(pro_id)
            .execute(&pool)
            .await
            .expect("expire pro subscription");

            // Listing accounts still shows Alt.
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                "/api/v1/platform-accounts?platform=tiktok",
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["accounts"]
                    .as_array()
                    .unwrap()
                    .len(),
                2
            );

            // Browsing Alt items & collections still succeeds (200).
            let (status, _, _) = send_http_request(
                addr,
                "GET",
                "/api/v1/items?account_slot=alt",
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/collections?platform=tiktok&account_id={tiktok_alt_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                &format!(
                    "/api/v1/collections/{alt_recipes_id}/items?platform=tiktok&account_id={tiktok_alt_id}"
                ),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            // Renaming Alt account itself is still allowed (200).
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                &format!("/api/v1/platform-accounts/{tiktok_alt_id}"),
                Some(&pro_cookie),
                Some(r#"{"label":"@creator-archived"}"#),
            )
            .await;
            assert_eq!(status, 200, "renaming expired-Pro Alt must succeed: {body}");

            // Creating a manual collection into Alt returns 402 pro_required (multi_account).
            let (status, _, body) = send_http_request(
                addr,
                "POST",
                "/api/v1/collections?platform=tiktok",
                Some(&pro_cookie),
                Some(
                    &json!({ "name": "Blocked Alt Folder", "account_id": tiktok_alt_id })
                        .to_string(),
                ),
            )
            .await;
            assert_eq!(status, 402, "creating collection in expired-Pro Alt must fail: {body}");
            let expired_col_err: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(expired_col_err["code"], "pro_required");
            assert_eq!(expired_col_err["feature"], "multi_account");

            // Renaming a manual collection in Alt returns 402 pro_required.
            let (status, _, body) = send_http_request(
                addr,
                "PATCH",
                &format!("/api/v1/collections/{alt_recipes_id}?platform=tiktok"),
                Some(&pro_cookie),
                Some(
                    &json!({ "name": "Blocked Rename", "account_id": tiktok_alt_id }).to_string(),
                ),
            )
            .await;
            assert_eq!(status, 402, "renaming collection in expired-Pro Alt must fail: {body}");
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["code"],
                "pro_required"
            );

            // Importing into Alt returns 402 pro_required (multi_account).
            let (status, body) = send_multipart_request(
                addr,
                &format!("/api/v1/imports/tiktok?account_id={tiktok_alt_id}"),
                &pro_cookie,
                "file",
                "user_data_tiktok.json",
                tiktok_export,
            )
            .await;
            assert_eq!(status, 402, "importing into expired-Pro Alt must fail: {body}");
            let expired_imp_err: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(expired_imp_err["code"], "pro_required");
            assert_eq!(expired_imp_err["feature"], "multi_account");

            // Deleting a manual collection in expired-Pro Alt is allowed (200).
            let (status, _, body) = send_http_request(
                addr,
                "DELETE",
                &format!(
                    "/api/v1/collections/{alt_recipes_id}?platform=tiktok&account_id={tiktok_alt_id}"
                ),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(
                status, 200,
                "deleting manual collection in expired-Pro Alt must succeed: {body}"
            );

            // Deleting the Alt account itself is allowed (200) and cascades ONLY Alt's data!
            let (status, _, body) = send_http_request_with_headers(
                addr,
                "DELETE",
                &format!("/api/v1/platform-accounts/{tiktok_alt_id}"),
                &[("Cookie", &pro_cookie)],
                None,
            )
            .await;
            assert_eq!(
                status, 200,
                "deleting expired-Pro Alt account must succeed: {body}"
            );
            let deleted_alt: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(deleted_alt["deleted_account_id"], tiktok_alt_id.to_string());
            assert_eq!(deleted_alt["deleted_items"], 1);

            // Main TikTok item & Main "Recipes" collection must remain 100% untouched!
            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/items?platform=tiktok&account_id={tiktok_main_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap()["items"]
                    .as_array()
                    .unwrap()
                    .len(),
                1
            );

            let (status, _, body) = send_http_request(
                addr,
                "GET",
                &format!("/api/v1/collections?platform=tiktok&account_id={tiktok_main_id}"),
                Some(&pro_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            let remaining_main_cols: Value = serde_json::from_str(&body).unwrap();
            assert!(
                remaining_main_cols
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|c| c["name"] == "Recipes"),
                "Main TikTok collection must survive Alt deletion"
            );

            server.abort();
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(join_err) = outcome {
        std::panic::resume_unwind(join_err.into_panic());
    }
}
