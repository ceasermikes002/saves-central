use super::{
    TEST_AUTH_SECRET, create_isolated_schema_pool, drop_isolated_schema, send_http_request,
    signup_test_user,
};
use crate::{
    auth,
    config::{self, DEFAULT_FRONTEND_URL},
    db, email, logging, platforms,
    routes::{
        AppState, PlatformQuery, build_app,
        collections::{
            CollectionItemsQuery, CollectionNamePayload, MoveItemsPayload, ReassignItemPayload,
            create_collection, delete_collection, get_collection_items, get_collections,
            move_collection_items, reassign_item, rename_collection, undo_collection_item,
        },
        imports::{create_batch, get_batch, get_import_status},
    },
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use platforms::x::crypto::TokenCipher;
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
async fn verifies_full_collection_lifecycle_and_user_isolation_on_live_postgres() {
    config::load_env_files();
    logging::init();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_tmp_{}", Uuid::new_v4().simple());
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
                billing: crate::billing::BillingService::disabled_for_test(),
            };
            let state = Arc::new(app_state.clone());

            // 0. Verify end-to-end HTTP auth cookie flow on the real Axum router.
            let app = build_app(
                app_state,
                auth_state.clone(),
                config::DEFAULT_MAX_IMPORT_BODY_BYTES,
            );
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind ephemeral test listener");
            let addr = listener.local_addr().expect("listener local addr");
            let server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });

            let (status, _, _) =
                send_http_request(addr, "GET", "/api/v1/collections", None, None).await;
            assert_eq!(status, 401, "unauthenticated request must return 401");

            let signup_payload = json!({
                "email": "http-user@example.com",
                "password": "password123",
                "name": "HTTP User"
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
            let set_cookie = headers
                .iter()
                .find(|(k, _)| k == "set-cookie")
                .map(|(_, v)| v.split(';').next().unwrap().to_owned())
                .expect("signup must set signed session cookie");

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                "/api/v1/auth/session",
                Some(&set_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, body) = send_http_request(
                addr,
                "GET",
                "/api/v1/collections",
                Some(&set_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);
            assert_eq!(body.trim(), "[]");

            let (status, _, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/logout",
                Some(&set_cookie),
                None,
            )
            .await;
            assert_eq!(status, 200);

            let (status, _, _) = send_http_request(
                addr,
                "GET",
                "/api/v1/collections",
                Some(&set_cookie),
                None,
            )
            .await;
            assert_eq!(status, 401, "revoked session cookie must return 401");

            let login_payload = json!({
                "email": "http-user@example.com",
                "password": "password123"
            })
            .to_string();
            let (status, headers, _) = send_http_request(
                addr,
                "POST",
                "/api/v1/auth/login",
                None,
                Some(&login_payload),
            )
            .await;
            assert_eq!(status, 200);
            assert!(headers.iter().any(|(k, _)| k == "set-cookie"));

            server.abort();

            let alice = signup_test_user(&auth_state, "alice@example.com", "Alice").await;
            let bob = signup_test_user(&auth_state, "bob@example.com", "Bob").await;

            // 0b. Before any import, manual import status reports has_import = false.
            let (_, Json(initial_status)) = get_import_status(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("initial import status");
            assert_eq!(initial_status.platform, "instagram");
            assert!(!initial_status.has_import);
            assert!(initial_status.last_imported_at.is_none());
            assert_eq!(initial_status.total_saved_items, 0);

            // 1. Initial Instagram import for Alice: 1 exported collection ("Design") + 3 unassigned ("Other") posts.
            let alice_ig_main = crate::repositories::platform_accounts::ensure_main_account(
                &pool,
                alice.user.id,
                "instagram",
            )
            .await
            .unwrap_or_else(|_| panic!("ensure Alice Instagram main account"));
            let batch_id = create_batch(&pool, alice.user.id, alice_ig_main.id)
                .await
                .expect("create batch");
            let posts = json!([
                {
                    "timestamp": 1700000100,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"},
                        {"label": "Caption", "value": "Grid typography tips"},
                        {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "designer"}]}]}
                    ]
                },
                {
                    "timestamp": 1700000400,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER1/"},
                        {"label": "Caption", "value": "Kyoto Café ramen guide"},
                        {"title": "Hashtags", "dict": [{"dict": [{"label": "Name", "value": "japan"}]}]},
                        {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "foodie"}]}]}
                    ]
                },
                {
                    "timestamp": 1700000300,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER2/"},
                        {"label": "Caption", "value": "Minimalist desk tour"},
                        {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "setup"}]}]}
                    ]
                },
                {
                    "timestamp": 1700000200,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER3/"},
                        {"label": "Caption", "value": "Osaka street photography"},
                        {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "lens"}]}]}
                    ]
                }
            ]);
            let collections = json!([
                {
                    "timestamp": 1700000100,
                    "label_values": [
                        {"label": "Name", "value": "Design"},
                        {"label": "Type", "value": "Default"},
                        {"label": "Privacy", "value": "Private"},
                        {"title": "Media", "dict": [
                            {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}]}
                        ]}
                    ]
                }
            ]);
            let parsed = platforms::instagram::model::parse(posts, collections)
                .expect("parse initial export");
            platforms::instagram::importer::persist(
                &pool,
                alice.user.id,
                alice_ig_main.id,
                batch_id,
                parsed,
            )
            .await
            .expect("persist initial export");

            // 1b. Manual import status reflects Alice's completed import and remains empty for Bob.
            let (_, Json(after_import_status)) = get_import_status(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery {
                    platform: Some("instagram".to_owned()),
                    account_id: None,
                }),
            )
            .await
            .expect("alice import status after import");
            assert!(after_import_status.has_import);
            assert_eq!(after_import_status.last_batch_id, Some(batch_id));
            assert!(after_import_status.last_imported_at.is_some());
            assert_eq!(after_import_status.imported_items, Some(4));
            assert_eq!(after_import_status.imported_collections, Some(1));
            assert_eq!(after_import_status.total_saved_items, 4);

            // A failed subsequent batch must not hide the last completed import timestamp.
            let failed_batch_id = create_batch(&pool, alice.user.id, alice_ig_main.id)
                .await
                .expect("create failed batch");
            sqlx::query(
                "UPDATE import_batches SET status = 'failed', error_message = 'bad json', completed_at = NOW() WHERE id = $1",
            )
            .bind(failed_batch_id)
            .execute(&pool)
            .await
            .expect("mark batch failed");
            let (_, Json(status_after_failed)) = get_import_status(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("alice import status after failed batch");
            assert_eq!(status_after_failed.last_batch_id, Some(batch_id));

            let (_, Json(bob_status)) = get_import_status(
                State(state.clone()),
                bob.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("bob import status");
            assert!(!bob_status.has_import);
            assert_eq!(bob_status.total_saved_items, 0);

            // 2. Verify Alice's collections list includes Design (import) and Other (virtual, count 3).
            let (_, Json(list)) = get_collections(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("list collections");
            assert_eq!(list.len(), 2);
            let design = list.iter().find(|c| c.name == "Design").unwrap();
            assert_eq!(design.source, "import");
            assert_eq!(design.imported_item_count, 1);
            assert_eq!(design.manual_item_count, 0);
            let design_id = Uuid::parse_str(&design.id).unwrap();

            let other = list.iter().find(|c| c.id == "other").unwrap();
            assert_eq!(other.source, "virtual");
            assert_eq!(other.item_count, 3);

            // Verify strict user isolation: Bob sees zero collections and cannot access Alice's batch or collection.
            let (_, Json(bob_list)) = get_collections(
                State(state.clone()),
                bob.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("list bob collections");
            assert!(bob_list.is_empty(), "Bob must not see Alice's collections");

            let err = get_batch(State(state.clone()), bob.clone(), Path(batch_id))
                .await
                .err()
                .expect("Bob must not read Alice's import batch");
            assert_eq!(err.status, StatusCode::NOT_FOUND);

            let err = get_collection_items(
                State(state.clone()),
                bob.clone(),
                Path(design.id.clone()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: None,
                    q: None,
                }),
            )
            .await
            .err()
            .expect("Bob must not read Alice's collection");
            assert_eq!(err.status, StatusCode::NOT_FOUND);

            // Bob can create his own "Design" collection without colliding with Alice's.
            let (bob_status, Json(bob_design)) = create_collection(
                State(state.clone()),
                bob.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Design".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .expect("Bob can create identically named collection");
            assert_eq!(bob_status, StatusCode::CREATED);
            assert_ne!(bob_design.id, design.id);

            // 3. Verify exported collection & "other" cannot be renamed or deleted.
            let err = rename_collection(
                State(state.clone()),
                alice.clone(),
                Path(design.id.clone()),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Renamed".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("exported rename must fail");
            assert_eq!(err.status, StatusCode::FORBIDDEN);

            let err = delete_collection(
                State(state.clone()),
                alice.clone(),
                Path(design.id.clone()),
                Query(PlatformQuery::default()),
            )
            .await
            .err()
            .expect("exported delete must fail");
            assert_eq!(err.status, StatusCode::FORBIDDEN);

            let err = delete_collection(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(PlatformQuery::default()),
            )
            .await
            .err()
            .expect("other delete must fail");
            assert_eq!(err.status, StatusCode::FORBIDDEN);

            // 4. Verify emoji, reserved, and near-duplicate name checks.
            let err = create_collection(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Travel ✈️".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("emoji name must fail");
            assert_eq!(err.status, StatusCode::BAD_REQUEST);

            let err = create_collection(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Others".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("reserved name must fail");
            assert_eq!(err.status, StatusCode::BAD_REQUEST);

            let err = create_collection(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Desgin".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("near-duplicate name must fail");
            assert_eq!(err.status, StatusCode::CONFLICT);
            assert_eq!(err.conflicting_collection.as_deref(), Some("Design"));
            assert!(
                err.message.contains("existing collection 'Design'"),
                "conflict error must say 'collection', got: {}",
                err.message
            );

            // 4b. Verify accent-insensitive search ("cafe" matches "Café" and vice versa).
            let (_, Json(accent_search)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: None,
                    q: Some("cafe".to_owned()),
                }),
            )
            .await
            .expect("accent-insensitive search for 'cafe'");
            assert_eq!(accent_search.items.len(), 1);
            assert_eq!(accent_search.items[0].external_id.as_deref(), Some("OTHER1"));

            let (_, Json(accented_query_search)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: None,
                    q: Some("kyotó café".to_owned()),
                }),
            )
            .await
            .expect("accent-insensitive search for 'kyotó café'");
            assert_eq!(accented_query_search.items.len(), 1);
            assert_eq!(
                accented_query_search.items[0].external_id.as_deref(),
                Some("OTHER1")
            );

            // 5. Create, rename, and rename back a manual collection ("Travel").
            let (status, Json(created)) = create_collection(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "  Travel  ".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .expect("create manual collection");
            assert_eq!(status, StatusCode::CREATED);
            assert_eq!(created.name, "Travel");
            assert_eq!(created.source, "manual");
            let travel_id = Uuid::parse_str(&created.id).unwrap();

            // Bob cannot rename or delete Alice's manual collection.
            let err = rename_collection(
                State(state.clone()),
                bob.clone(),
                Path(created.id.clone()),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Hijacked".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("Bob must not rename Alice's collection");
            assert_eq!(err.status, StatusCode::NOT_FOUND);

            let Json(renamed) = rename_collection(
                State(state.clone()),
                alice.clone(),
                Path(created.id.clone()),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Trips".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .expect("rename manual collection");
            assert_eq!(renamed.name, "Trips");

            let Json(renamed_back) = rename_collection(
                State(state.clone()),
                alice.clone(),
                Path(created.id.clone()),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Travel".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .expect("rename back to Travel");
            assert_eq!(renamed_back.name, "Travel");

            // 6. Search & keyset cursor pagination on "other" while moving items out.
            let (_, Json(search_res)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: None,
                    q: Some("japan".to_owned()),
                }),
            )
            .await
            .expect("search other by hashtag");
            assert_eq!(search_res.items.len(), 1);
            let other1_id = search_res.items[0].id;

            // Bob cannot move Alice's unassigned item into Bob's collection.
            let err = move_collection_items(
                State(state.clone()),
                bob.clone(),
                Path(bob_design.id.clone()),
                Query(PlatformQuery::default()),
                Json(MoveItemsPayload {
                    item_ids: vec![other1_id],
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("Bob must not move Alice's items");
            assert_eq!(err.status, StatusCode::NOT_FOUND);

            let (_, Json(first_cursor_page)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(1),
                    cursor: None,
                    source: None,
                    q: None,
                }),
            )
            .await
            .expect("fetch first cursor page of other");
            assert_eq!(first_cursor_page.items.len(), 1);
            assert_eq!(first_cursor_page.items[0].id, other1_id);
            assert!(first_cursor_page.pagination.has_more);
            let cursor_after_first = first_cursor_page
                .pagination
                .next_cursor
                .clone()
                .expect("next_cursor expected");

            // Move item #1 out of "Other" into "Travel", then advance using the saved cursor.
            let Json(moved_one) = move_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(travel_id.to_string()),
                Query(PlatformQuery::default()),
                Json(MoveItemsPayload {
                    item_ids: vec![other1_id],
                    account_id: None,
                }),
            )
            .await
            .expect("move first other item to Travel");
            assert_eq!(moved_one.moved_count, 1);

            // Moving the same item again must conflict (it is no longer in "Other").
            let err = move_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(design_id.to_string()),
                Query(PlatformQuery::default()),
                Json(MoveItemsPayload {
                    item_ids: vec![other1_id],
                    account_id: None,
                }),
            )
            .await
            .err()
            .expect("already-assigned move must fail");
            assert_eq!(err.status, StatusCode::CONFLICT);

            // Fetch remaining 2 items via cursor — verifies zero skipped items after moving #1.
            let (_, Json(next_cursor_page)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path("other".to_owned()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: None,
                    per_page: Some(10),
                    cursor: Some(cursor_after_first),
                    source: None,
                    q: None,
                }),
            )
            .await
            .expect("fetch cursor page after move");
            assert_eq!(next_cursor_page.items.len(), 2);
            assert!(!next_cursor_page.pagination.has_more);
            let other2_id = next_cursor_page.items[0].id;
            let other3_id = next_cursor_page.items[1].id;

            // 7. Bulk-move remaining 2 items into exported "Design" -> "Other" disappears from list!
            let Json(bulk_moved) = move_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(design_id.to_string()),
                Query(PlatformQuery::default()),
                Json(MoveItemsPayload {
                    item_ids: vec![other2_id, other3_id],
                    account_id: None,
                }),
            )
            .await
            .expect("bulk move into Design");
            assert_eq!(bulk_moved.moved_count, 2);

            let (_, Json(list_after_empty_other)) = get_collections(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("list collections when other is empty");
            assert!(
                list_after_empty_other.iter().all(|c| c.id != "other"),
                "Other must be hidden when empty"
            );
            let design_merged = list_after_empty_other
                .iter()
                .find(|c| c.id == design_id.to_string())
                .unwrap();
            assert_eq!(design_merged.imported_item_count, 1);
            assert_eq!(design_merged.manual_item_count, 2);

            // 8. Branch filtering & undo/reassign rules on Design.
            let (_, Json(design_import_branch)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(design_id.to_string()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: Some("import".to_owned()),
                    q: None,
                }),
            )
            .await
            .expect("fetch import branch");
            assert_eq!(design_import_branch.items.len(), 1);
            assert_eq!(
                design_import_branch.items[0].membership_source.as_deref(),
                Some("import")
            );
            let design_imported_item_id = design_import_branch.items[0].id;

            let (_, Json(design_manual_branch)) = get_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(design_id.to_string()),
                Query(CollectionItemsQuery {
                    platform: None,
                    account_id: None,
                    page: Some(1),
                    per_page: Some(20),
                    cursor: None,
                    source: Some("manual".to_owned()),
                    q: None,
                }),
            )
            .await
            .expect("fetch manual branch");
            assert_eq!(design_manual_branch.items.len(), 2);

            // Cannot undo imported item.
            let err = undo_collection_item(
                State(state.clone()),
                alice.clone(),
                Path((design_id.to_string(), design_imported_item_id)),
                Query(PlatformQuery::default()),
            )
            .await
            .err()
            .expect("undo imported item must fail");
            assert_eq!(err.status, StatusCode::FORBIDDEN);

            // Undo one manual item -> "Other" reappears with count 1.
            let Json(undone) = undo_collection_item(
                State(state.clone()),
                alice.clone(),
                Path((design_id.to_string(), other2_id)),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("undo manual move");
            assert!(undone.undone);

            let (_, Json(list_other_back)) = get_collections(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("list after undo");
            let other_back = list_other_back.iter().find(|c| c.id == "other").unwrap();
            assert_eq!(other_back.item_count, 1);

            // Reassign the other manual item from Design -> Travel.
            let Json(reassigned) = reassign_item(
                State(state.clone()),
                alice.clone(),
                Path(other3_id),
                Query(PlatformQuery::default()),
                Json(ReassignItemPayload {
                    from_collection_id: design_id,
                    to_collection_id: travel_id,
                    account_id: None,
                }),
            )
            .await
            .expect("reassign manual item");
            assert_eq!(reassigned.to_collection_id, travel_id);

            // 9. Re-import: "Design" renamed to "Inspiration" on IG, and "Travel" now exists on IG too!
            let batch2_id = create_batch(&pool, alice.user.id, alice_ig_main.id)
                .await
                .expect("create batch 2");
            let posts2 = json!([
                {
                    "timestamp": 1700000100,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}
                    ]
                },
                {
                    "timestamp": 1700000400,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER1/"}
                    ]
                },
                {
                    "timestamp": 1700000300,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER2/"}
                    ]
                },
                {
                    "timestamp": 1700000200,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/OTHER3/"}
                    ]
                },
                {
                    "timestamp": 1700000500,
                    "label_values": [
                        {"label": "URL", "value": "https://www.instagram.com/reel/TRAVEL_IG/"}
                    ]
                }
            ]);
            let collections2 = json!([
                {
                    "timestamp": 1700000500,
                    "label_values": [
                        {"label": "Name", "value": "Inspiration"},
                        {"title": "Media", "dict": [
                            {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/DESIGN1/"}]}
                        ]}
                    ]
                },
                {
                    "timestamp": 1700000500,
                    "label_values": [
                        {"label": "Name", "value": "Travel"},
                        {"title": "Media", "dict": [
                            {"dict": [{"label": "URL", "value": "https://www.instagram.com/reel/TRAVEL_IG/"}]}
                        ]}
                    ]
                }
            ]);
            let parsed2 = platforms::instagram::model::parse(posts2, collections2)
                .expect("parse re-import");
            platforms::instagram::importer::persist(
                &pool,
                alice.user.id,
                alice_ig_main.id,
                batch2_id,
                parsed2,
            )
            .await
            .expect("persist re-import");

            let (_, Json(list_after_reimport)) = get_collections(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("list after re-import");
            // Old "Design" had 0 manual items left -> pruned. "Inspiration" created.
            assert!(list_after_reimport.iter().all(|c| c.name != "Design"));
            assert!(list_after_reimport.iter().any(|c| c.name == "Inspiration"));
            // "Travel" merged into the same ID, promoted to import, with 1 imported + 2 manual items!
            let merged_travel = list_after_reimport
                .iter()
                .find(|c| c.name == "Travel")
                .expect("merged Travel collection");
            assert_eq!(merged_travel.id, travel_id.to_string());
            assert_eq!(merged_travel.source, "import");
            assert_eq!(merged_travel.imported_item_count, 1);
            assert_eq!(merged_travel.manual_item_count, 2);

            // 10. Create a new manual collection, move OTHER2 into it, then delete it -> returns to Other!
            let (_, Json(temp_cat)) = create_collection(
                State(state.clone()),
                alice.clone(),
                Query(PlatformQuery::default()),
                Json(CollectionNamePayload {
                    name: "Temporary".to_owned(),
                    platform: None,
                    account_id: None,
                }),
            )
            .await
            .expect("create temporary manual collection");
            let Json(moved_temp) = move_collection_items(
                State(state.clone()),
                alice.clone(),
                Path(temp_cat.id.clone()),
                Query(PlatformQuery::default()),
                Json(MoveItemsPayload {
                    item_ids: vec![other2_id],
                    account_id: None,
                }),
            )
            .await
            .expect("move OTHER2 to Temporary");
            assert_eq!(moved_temp.moved_count, 1);

            let Json(deleted) = delete_collection(
                State(state.clone()),
                alice.clone(),
                Path(temp_cat.id),
                Query(PlatformQuery::default()),
            )
            .await
            .expect("delete temporary manual collection");
            assert_eq!(deleted.returned_to_other_count, 1);

            let (_, Json(final_list)) = get_collections(
                State(state.clone()),
                alice,
                Query(PlatformQuery::default()),
            )
            .await
            .expect("final list");
            let final_other = final_list.iter().find(|c| c.id == "other").unwrap();
            assert_eq!(final_other.item_count, 1);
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
#[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
async fn verifies_ai_search_candidate_and_hydration_queries_on_live_postgres() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_ai_search_{}", Uuid::new_v4().simple());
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
            let alice = signup_test_user(&auth_state, "alice-ai@example.com", "Alice").await;

            let alice_x_main = crate::repositories::platform_accounts::ensure_main_account(
                &pool,
                alice.user.id,
                "x",
            )
            .await
            .unwrap_or_else(|_| panic!("ensure Alice X main account"));
            let alice_ig_main = crate::repositories::platform_accounts::ensure_main_account(
                &pool,
                alice.user.id,
                "instagram",
            )
            .await
            .unwrap_or_else(|_| panic!("ensure Alice Instagram main account"));

            let item_id = Uuid::new_v4();
            sqlx::query(
                r#"
                INSERT INTO saved_items (
                    id, user_id, platform, platform_account_id, identity_key, url, canonical_url,
                    caption, hashtags, owner_name, owner_username, raw_data
                )
                VALUES (
                    $1, $2, 'x', $3, 'ai-test-1', 'https://x.com/u/status/1', 'https://x.com/u/status/1',
                    'Check out Base UI for accessible headless React components',
                    ARRAY['react', 'ui'], 'Alex', 'alexdev',
                    '{"media":[{"media_key":"m1","type":"photo","alt_text":"UI kit preview"}]}'::jsonb
                )
                "#,
            )
            .bind(item_id)
            .bind(alice.user.id)
            .bind(alice_x_main.id)
            .execute(&pool)
            .await
            .expect("insert sample saved item");

            let (candidates, total) = crate::repositories::saved_items::list_ai_search_candidates(
                &pool,
                alice.user.id,
                None,
                None,
                "main",
                &["ui".to_owned(), "framework".to_owned()],
                50,
            )
            .await
            .unwrap_or_else(|_| panic!("list_ai_search_candidates failed on live Postgres"));

            assert_eq!(total, 1);
            assert_eq!(candidates.len(), 1);
            assert_eq!(candidates[0].id, item_id);
            assert_eq!(candidates[0].media_alt_texts, vec!["UI kit preview"]);

            let hydrated = crate::repositories::saved_items::fetch_saved_items_by_ids(
                &pool,
                alice.user.id,
                &[item_id],
            )
            .await
            .unwrap_or_else(|_| panic!("fetch_saved_items_by_ids failed on live Postgres"));
            assert_eq!(hydrated.len(), 1);
            assert_eq!(hydrated[0].id, item_id);
            assert_eq!(hydrated[0].platform_account_id, alice_x_main.id);
            assert_eq!(hydrated[0].account_slot, "main");
            assert_eq!(hydrated[0].account_label, "Main");

            // Insert a second item and run with limit=1 to exercise the large-library CTE branch too.
            let item_id_2 = Uuid::new_v4();
            sqlx::query(
                r#"
                INSERT INTO saved_items (
                    id, user_id, platform, platform_account_id, identity_key, url, canonical_url,
                    caption, hashtags, owner_name, owner_username, raw_data
                )
                VALUES (
                    $1, $2, 'instagram', $3, 'ai-test-2', 'https://instagram.com/p/2', 'https://instagram.com/p/2',
                    'Homemade sourdough recipe with 75% hydration',
                    ARRAY['baking'], 'Chef', 'chef_ig', '{}'::jsonb
                )
                "#,
            )
            .bind(item_id_2)
            .bind(alice.user.id)
            .bind(alice_ig_main.id)
            .execute(&pool)
            .await
            .expect("insert second sample saved item");

            let (capped_candidates, capped_total) =
                crate::repositories::saved_items::list_ai_search_candidates(
                    &pool,
                    alice.user.id,
                    None,
                    None,
                    "main",
                    &["sourdough".to_owned()],
                    1,
                )
                .await
                .unwrap_or_else(|_| {
                    panic!("large-library list_ai_search_candidates failed on live Postgres")
                });
            assert_eq!(capped_total, 2);
            assert_eq!(capped_candidates.len(), 1);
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
#[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
async fn verifies_youtube_takeout_import_and_collection_queries_on_live_postgres() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_yt_import_{}", Uuid::new_v4().simple());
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
            let alice = signup_test_user(&auth_state, "alice-yt@example.com", "Alice").await;

            let playlists_csv = concat!(
                "Playlist ID,Add new videos to top,Playlist Title (Original),Playlist Title (Original) Language,Playlist Create Timestamp,Playlist Update Timestamp,Playlist Video Order,Playlist Visibility\n",
                "PL1,False,DEVSTUFF,,2026-03-14T14:41:27+00:00,2026-03-14T14:41:27+00:00,Manual,Private\n",
                "PL2,True,Watch later,en_US,2022-11-16T15:08:49+00:00,2026-11-13T04:36:19+00:00,Manual,Private\n\n"
            );
            let devstuff_csv = "Video ID,Playlist Video Creation Timestamp\nXn-gtHDsaPY,2026-03-14T14:41:27+00:00\n\n";
            let watch_later_csv = concat!(
                "Video ID,Playlist Video Creation Timestamp\n",
                "psLc-46GqY0,2026-11-13T04:36:19+00:00\n",
                "Xn-gtHDsaPY,2026-10-05T19:49:23+00:00\n\n"
            );

            let mut parsed = platforms::youtube::model::parse(vec![
                platforms::youtube::model::UploadedCsvFile {
                    filename: "playlists.csv".to_owned(),
                    bytes: playlists_csv.as_bytes().to_vec(),
                },
                platforms::youtube::model::UploadedCsvFile {
                    filename: "DEVSTUFF-videos.csv".to_owned(),
                    bytes: devstuff_csv.as_bytes().to_vec(),
                },
                platforms::youtube::model::UploadedCsvFile {
                    filename: "Watch later-videos.csv".to_owned(),
                    bytes: watch_later_csv.as_bytes().to_vec(),
                },
            ])
            .expect("parse YouTube Takeout CSVs");
            parsed.items[0].title = Some("Rust & Postgres Deep Dive".to_owned());
            parsed.items[0].owner_name = Some("Dev Channel".to_owned());

            let alice_yt_main = crate::repositories::platform_accounts::ensure_main_account(
                &pool,
                alice.user.id,
                "youtube",
            )
            .await
            .unwrap_or_else(|_| panic!("ensure Alice YouTube main account"));

            let batch_id = crate::routes::imports::create_batch_for_platform(
                &pool,
                alice.user.id,
                "youtube",
                alice_yt_main.id,
            )
            .await
            .expect("create YouTube batch");

            platforms::youtube::importer::persist(
                &pool,
                alice.user.id,
                alice_yt_main.id,
                batch_id,
                parsed,
            )
            .await
            .expect("persist YouTube import");

            let yt_collections = crate::repositories::collections::list_collections(
                &pool,
                alice.user.id,
                "youtube",
                alice_yt_main.id,
            )
            .await
            .unwrap_or_else(|_| panic!("list YouTube collections failed"));
            assert_eq!(yt_collections.len(), 2);

            let all_items = crate::repositories::saved_items::list_saved_items(
                &pool,
                alice.user.id,
                crate::repositories::saved_items::ListSavedItemsParams {
                    platform: Some("youtube".to_owned()),
                    account_id: None,
                    account_slot: None,
                    collection_id: None,
                    query: Some("Postgres".to_owned()),
                    page: Some(1),
                    per_page: Some(24),
                    cursor: None,
                },
            )
            .await
            .unwrap_or_else(|_| panic!("list YouTube saved items failed"));
            assert_eq!(all_items.counts.youtube, 1);
            assert_eq!(all_items.items.len(), 1);
            assert_eq!(
                all_items.items[0].title.as_deref(),
                Some("Rust & Postgres Deep Dive")
            );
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
#[ignore = "requires live DATABASE_URL; runs in an isolated temporary schema"]
async fn verifies_pinterest_sar_import_and_collection_queries_on_live_postgres() {
    config::load_env_files();
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for live verification");
    let schema = format!("verify_pinterest_import_{}", Uuid::new_v4().simple());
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
            let alice = signup_test_user(&auth_state, "alice-pinterest@example.com", "Alice").await;

            let html = r#"<!DOCTYPE html>
<html><head><title>Subject Access Request Data - Pins</title></head>
<body><div id="contents">
<a href="https://www.pinterest.com/pin/1140677411906691011/">https://www.pinterest.com/pin/1140677411906691011/</a>
<br>
Title: UI Grid Inspiration <br>
Details: Editorial bento card layout #ui #inspo <br>
Image: 48fe0099d8349dcff77030494b7b2503 <br>
Is Native: Yes <br>
Board Id: 1140677480560919160 <br>
Board Name: UI INSPO <br>
Is Video: No <br>
Ip Address: 148.252.147.52 <br>
Username: alicepins <br>
Alt Text: No data <br>
Canonical Link: <a href="https://beew.studio/">https://beew.studio/</a>
<br>
Story Pin Media: No data <br>
Video: No data <br>
Created at: 2026/08/07 21:16:46 <br>
Alive: No <br>
Is a repin: Yes <br>
Private: Yes
<br><br>
<a href="https://www.pinterest.com/pin/1140677411891647709/">https://www.pinterest.com/pin/1140677411891647709/</a>
<br>
Title: No data <br>
Details: No data <br>
Image: 5b6e93a8765c3ce0f6e0ff48366eb303 <br>
Is Native: No <br>
Board Id: No data <br>
Board Name: No data <br>
Is Video: No <br>
Ip Address: 81.99.99.224 <br>
Username: alicepins <br>
Alt Text: No data <br>
Canonical Link: No data
<br>
Story Pin Media: No data <br>
Video: No data <br>
Created at: 2025/12/12 20:32:02 <br>
Alive: Yes <br>
Is a repin: Yes <br>
Private: No
<br><br>
</div></body></html>"#;

            let parsed = platforms::pinterest::model::parse(vec![
                platforms::pinterest::model::PinterestUploadedFile {
                    filename: "0001.html".to_owned(),
                    bytes: html.as_bytes().to_vec(),
                },
            ])
            .expect("parse Pinterest SAR HTML");

            let alice_pin_main = crate::repositories::platform_accounts::ensure_main_account(
                &pool,
                alice.user.id,
                "pinterest",
            )
            .await
            .unwrap_or_else(|_| panic!("ensure Alice Pinterest main account"));

            let batch_id = crate::routes::imports::create_batch_for_platform(
                &pool,
                alice.user.id,
                "pinterest",
                alice_pin_main.id,
            )
            .await
            .expect("create Pinterest batch");

            platforms::pinterest::importer::persist(
                &pool,
                alice.user.id,
                alice_pin_main.id,
                batch_id,
                parsed,
            )
            .await
            .expect("persist Pinterest import");

            let boards = crate::repositories::collections::list_collections(
                &pool,
                alice.user.id,
                "pinterest",
                alice_pin_main.id,
            )
            .await
            .unwrap_or_else(|_| panic!("list Pinterest collections failed"));
            assert_eq!(boards.len(), 2); // UI INSPO + Other (unassigned pin)

            let all_items = crate::repositories::saved_items::list_saved_items(
                &pool,
                alice.user.id,
                crate::repositories::saved_items::ListSavedItemsParams {
                    platform: Some("pinterest".to_owned()),
                    account_id: None,
                    account_slot: None,
                    collection_id: None,
                    query: Some("bento".to_owned()),
                    page: Some(1),
                    per_page: Some(24),
                    cursor: None,
                },
            )
            .await
            .unwrap_or_else(|_| panic!("list Pinterest saved items failed"));
            assert_eq!(all_items.counts.pinterest, 1);
            assert_eq!(all_items.items.len(), 1);
            assert_eq!(
                all_items.items[0].title.as_deref(),
                Some("UI Grid Inspiration")
            );
            assert_eq!(
                all_items.items[0].raw_data["is_private"].as_bool(),
                Some(true)
            );
            assert_eq!(all_items.items[0].raw_data["alive"].as_bool(), Some(false));
        }
    })
    .await;

    pool.close().await;
    drop_isolated_schema(&database_url, &schema).await;

    if let Err(join_err) = outcome {
        std::panic::resume_unwind(join_err.into_panic());
    }
}
