//! HTTP API for importing Instagram saves and browsing saved collections.

mod db;
mod platforms;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{net::SocketAddr, sync::Arc};
use uuid::Uuid;

const OTHER_COLLECTION_ID: &str = "other";

/// Shared application state for request handlers.
#[derive(Clone)]
struct AppState {
    pool: PgPool,
}

/// Result and status fields for an Instagram import batch.
#[derive(Serialize)]
struct BatchResponse {
    id: Uuid,
    platform: String,
    status: String,
    total_items: Option<i32>,
    total_collections: Option<i32>,
    imported_items: Option<i32>,
    imported_collections: Option<i32>,
    discrepancies: Vec<Value>,
    error_message: Option<String>,
    started_at: DateTime<Utc>,
    completed_at: Option<DateTime<Utc>>,
}

/// Collection metadata and the number of saved posts it contains.
#[derive(sqlx::FromRow, Serialize)]
struct CollectionSummary {
    id: String,
    name: String,
    source_name: String,
    collection_type: Option<String>,
    privacy: Option<String>,
    item_count: i64,
}

/// Collection metadata returned alongside a page of saved posts.
#[derive(sqlx::FromRow, Serialize)]
struct CollectionDetails {
    id: String,
    name: String,
    source_name: String,
    collection_type: Option<String>,
    privacy: Option<String>,
    updated_at_source: Option<DateTime<Utc>>,
}

/// Saved-post metadata returned by the collection browsing API.
#[derive(sqlx::FromRow, Serialize)]
struct SavedPostResponse {
    id: Uuid,
    external_id: Option<String>,
    url: String,
    canonical_url: String,
    caption: Option<String>,
    title: Option<String>,
    hashtags: Vec<String>,
    owner_name: Option<String>,
    owner_username: Option<String>,
    owner_url: Option<String>,
    saved_at: Option<DateTime<Utc>>,
    raw_data: Value,
}

/// Pagination parameters and result counts for a collection page.
#[derive(Serialize)]
struct PageInfo {
    page: i64,
    per_page: i64,
    total_items: i64,
    total_pages: i64,
}

/// Collection details, saved posts, and pagination information.
#[derive(Serialize)]
struct CollectionItemsResponse {
    collection: CollectionDetails,
    items: Vec<SavedPostResponse>,
    pagination: PageInfo,
}

/// Optional page number and page size supplied as query parameters.
#[derive(Deserialize)]
struct PaginationQuery {
    page: Option<i64>,
    per_page: Option<i64>,
}

/// Error details serialized into an HTTP error response.
struct ApiError {
    status: StatusCode,
    id: Option<Uuid>,
    message: String,
}

impl IntoResponse for ApiError {
    /// Converts the error into its configured status code and JSON body.
    fn into_response(self) -> Response {
        let mut body = json!({ "error": self.message });
        if let Some(id) = self.id {
            body["id"] = json!(id);
            body["status"] = json!("failed");
        }
        (self.status, Json(body)).into_response()
    }
}

/// Creates a processing batch before an Instagram import is parsed.
async fn create_batch(pool: &PgPool) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO import_batches (id, platform, status) VALUES ($1, 'instagram', 'processing')",
    )
    .bind(id)
    .execute(pool)
    .await?;
    Ok(id)
}

/// Marks an import batch as failed and stores its error message.
async fn fail_batch(pool: &PgPool, id: Uuid, message: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE import_batches SET status = 'failed', error_message = $2, completed_at = NOW() WHERE id = $1",
    )
    .bind(id)
    .bind(message)
    .execute(pool)
    .await?;
    Ok(())
}

/// Accepts both Instagram export files and imports their saved posts and collections.
async fn import_instagram(
    State(state): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> Result<Json<BatchResponse>, ApiError> {
    let batch_id = create_batch(&state.pool).await.map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not create import batch: {error}"),
    })?;

    let mut saved_posts = None;
    let mut saved_collections = None;
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                let message = format!("Invalid multipart upload: {error}");
                fail_batch(&state.pool, batch_id, &message)
                    .await
                    .map_err(|failure| ApiError {
                        status: StatusCode::INTERNAL_SERVER_ERROR,
                        id: Some(batch_id),
                        message: format!("{message}; could not record failure: {failure}"),
                    })?;
                return Err(ApiError {
                    status: StatusCode::BAD_REQUEST,
                    id: Some(batch_id),
                    message,
                });
            }
        };
        let name = field.name().unwrap_or_default().to_owned();
        let bytes = match field.bytes().await {
            Ok(bytes) => bytes,
            Err(error) => {
                let message = format!("Could not read {name}: {error}");
                fail_batch(&state.pool, batch_id, &message)
                    .await
                    .map_err(|failure| ApiError {
                        status: StatusCode::INTERNAL_SERVER_ERROR,
                        id: Some(batch_id),
                        message: format!("{message}; could not record failure: {failure}"),
                    })?;
                return Err(ApiError {
                    status: StatusCode::BAD_REQUEST,
                    id: Some(batch_id),
                    message,
                });
            }
        };
        if name != "saved_posts" && name != "saved_collections" {
            continue;
        }
        let target = if name == "saved_posts" {
            &mut saved_posts
        } else {
            &mut saved_collections
        };
        if target.replace(bytes.to_vec()).is_some() {
            fail_batch(
                &state.pool,
                batch_id,
                &format!("Duplicate multipart field: {name}"),
            )
            .await
            .map_err(|error| ApiError {
                status: StatusCode::INTERNAL_SERVER_ERROR,
                id: Some(batch_id),
                message: format!("Could not record import failure: {error}"),
            })?;
            return Err(ApiError {
                status: StatusCode::BAD_REQUEST,
                id: Some(batch_id),
                message: format!("Duplicate multipart field: {name}"),
            });
        }
    }

    let parse_error = |message: String| ApiError {
        status: StatusCode::UNPROCESSABLE_ENTITY,
        id: Some(batch_id),
        message,
    };
    let result = async {
        let posts = saved_posts.ok_or_else(|| "Missing saved_posts upload".to_owned())?;
        let collections =
            saved_collections.ok_or_else(|| "Missing saved_collections upload".to_owned())?;
        let posts: Value = serde_json::from_slice(&posts)
            .map_err(|error| format!("saved_posts is not valid JSON: {error}"))?;
        let collections: Value = serde_json::from_slice(&collections)
            .map_err(|error| format!("saved_collections is not valid JSON: {error}"))?;
        platforms::instagram::model::parse(posts, collections)
    }
    .await;

    let import = match result {
        Ok(import) => import,
        Err(message) => {
            fail_batch(&state.pool, batch_id, &message)
                .await
                .map_err(|error| ApiError {
                    status: StatusCode::INTERNAL_SERVER_ERROR,
                    id: Some(batch_id),
                    message: format!("Could not record import failure: {error}"),
                })?;
            return Err(parse_error(message));
        }
    };

    if let Err(error) = platforms::instagram::importer::persist(&state.pool, batch_id, import).await
    {
        let message = format!("Could not persist Instagram import: {error}");
        fail_batch(&state.pool, batch_id, &message)
            .await
            .map_err(|failure| ApiError {
                status: StatusCode::INTERNAL_SERVER_ERROR,
                id: Some(batch_id),
                message: format!("{message}; could not record failure: {failure}"),
            })?;
        return Err(ApiError {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            id: Some(batch_id),
            message,
        });
    }

    get_batch(State(state), Path(batch_id)).await
}

/// Retrieves the status and outcome of an import batch.
async fn get_batch(
    State(state): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> Result<Json<BatchResponse>, ApiError> {
    let row = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            Option<i32>,
            Option<i32>,
            Option<i32>,
            Option<i32>,
            Value,
            Option<String>,
            DateTime<Utc>,
            Option<DateTime<Utc>>,
        ),
    >(
        r#"
        SELECT id, platform, status, total_items, total_collections,
               imported_items, imported_collections, discrepancies,
               error_message, started_at, completed_at
        FROM import_batches WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not retrieve import batch: {error}"),
    })?
    .ok_or_else(|| ApiError {
        status: StatusCode::NOT_FOUND,
        id: None,
        message: "Import batch not found".to_owned(),
    })?;

    Ok(Json(BatchResponse {
        id: row.0,
        platform: row.1,
        status: row.2,
        total_items: row.3,
        total_collections: row.4,
        imported_items: row.5,
        imported_collections: row.6,
        discrepancies: row.7.as_array().cloned().unwrap_or_default(),
        error_message: row.8,
        started_at: row.9,
        completed_at: row.10,
    }))
}

/// Lists Instagram collections with their saved-post counts.
async fn get_collections(
    State(state): State<Arc<AppState>>,
) -> Result<(HeaderMap, Json<Vec<CollectionSummary>>), ApiError> {
    let rows = sqlx::query_as::<_, CollectionSummary>(
        r#"
        SELECT c.id::text AS id, c.name, c.source_name, c.type AS collection_type,
               c.privacy, COUNT(sic.saved_item_id) AS item_count
        FROM collections c
        LEFT JOIN saved_item_collections sic ON sic.collection_id = c.id
        WHERE c.platform = 'instagram'
        GROUP BY c.id
        ORDER BY c.name
        "#,
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not retrieve collections: {error}"),
    })?;

    let other_item_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items si
        WHERE si.platform = 'instagram'
          AND NOT EXISTS (
              SELECT 1
              FROM saved_item_collections sic
              WHERE sic.saved_item_id = si.id
          )
        "#,
    )
    .fetch_one(&state.pool)
    .await
    .map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not count uncategorized posts: {error}"),
    })?;
    let mut rows = rows;
    rows.push(CollectionSummary {
        id: OTHER_COLLECTION_ID.to_owned(),
        name: "Other".to_owned(),
        source_name: "Other".to_owned(),
        collection_type: None,
        privacy: None,
        item_count: other_item_count,
    });

    Ok((private_cache_headers(), Json(rows)))
}

/// Returns a page of saved posts and their exported metadata for a collection.
async fn get_collection_items(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<PaginationQuery>,
) -> Result<(HeaderMap, Json<CollectionItemsResponse>), ApiError> {
    let page = query.page.unwrap_or(1);
    let per_page = query.per_page.unwrap_or(20);
    if page < 1 || !(1..=100).contains(&per_page) {
        return Err(ApiError {
            status: StatusCode::BAD_REQUEST,
            id: None,
            message: "page must be at least 1 and per_page must be between 1 and 100".to_owned(),
        });
    }

    let offset = (page - 1).checked_mul(per_page).ok_or_else(|| ApiError {
        status: StatusCode::BAD_REQUEST,
        id: None,
        message: "page is too large".to_owned(),
    })?;

    let is_other = id == OTHER_COLLECTION_ID;
    let collection_id = if is_other {
        None
    } else {
        Some(Uuid::parse_str(&id).map_err(|_| ApiError {
            status: StatusCode::BAD_REQUEST,
            id: None,
            message: "Collection ID must be a UUID or 'other'".to_owned(),
        })?)
    };

    let collection = if is_other {
        CollectionDetails {
            id: OTHER_COLLECTION_ID.to_owned(),
            name: "Other".to_owned(),
            source_name: "Other".to_owned(),
            collection_type: None,
            privacy: None,
            updated_at_source: None,
        }
    } else {
        sqlx::query_as::<_, CollectionDetails>(
            r#"
            SELECT id::text AS id, name, source_name, type AS collection_type,
                   privacy, updated_at_source
            FROM collections
            WHERE id = $1 AND platform = 'instagram'
            "#,
        )
        .bind(collection_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|error| ApiError {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            id: None,
            message: format!("Could not retrieve collection: {error}"),
        })?
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            id: None,
            message: "Collection not found".to_owned(),
        })?
    };

    let total_items: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM saved_items si
        WHERE si.platform = 'instagram'
          AND (
              ($1 AND NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              ))
              OR
              (NOT $1 AND EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $2
              ))
          )
        "#,
    )
    .bind(is_other)
    .bind(collection_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not count collection posts: {error}"),
    })?;

    let rows = sqlx::query_as::<_, SavedPostResponse>(
        r#"
        SELECT si.id, si.external_id, si.url, si.canonical_url, si.caption, si.title, si.hashtags,
               si.owner_name, si.owner_username, si.owner_url, si.saved_at, si.raw_data
        FROM saved_items si
        WHERE si.platform = 'instagram'
          AND (
              ($1 AND NOT EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id
              ))
              OR
              (NOT $1 AND EXISTS (
                  SELECT 1 FROM saved_item_collections sic
                  WHERE sic.saved_item_id = si.id AND sic.collection_id = $2
              ))
          )
        ORDER BY si.saved_at DESC NULLS LAST, si.id
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(is_other)
    .bind(collection_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&state.pool)
    .await
    .map_err(|error| ApiError {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        id: None,
        message: format!("Could not retrieve collection posts: {error}"),
    })?;

    let total_pages = total_items / per_page + i64::from(total_items % per_page != 0);
    Ok((
        private_cache_headers(),
        Json(CollectionItemsResponse {
            collection,
            items: rows,
            pagination: PageInfo {
                page,
                per_page,
                total_items,
                total_pages,
            },
        }),
    ))
}

fn private_cache_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=60, stale-while-revalidate=300"),
    );
    headers
}

#[tokio::main]
/// Loads configuration, connects to PostgreSQL, and serves the API.
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    let database_url = std::env::var("DATABASE_URL")?;
    let pool = db::create_pool(&database_url).await?;
    println!("Connected to PostgreSQL database.");
    db::migrate(&pool).await?;
    let state = Arc::new(AppState { pool });
    let app = Router::new()
        .route("/api/v1/imports/instagram", post(import_instagram))
        .route("/api/v1/imports/{id}", get(get_batch))
        .route("/api/v1/collections", get(get_collections))
        .route("/api/v1/collections/{id}/items", get(get_collection_items))
        .layer(DefaultBodyLimit::max(20 * 1024 * 1024))
        .with_state(state);

    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "3000".to_owned())
        .parse()?;
    let address = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
