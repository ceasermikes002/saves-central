mod db;
mod platforms;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{net::SocketAddr, sync::Arc};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    pool: PgPool,
}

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

struct ApiError {
    status: StatusCode,
    id: Option<Uuid>,
    message: String,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = json!({ "error": self.message });
        if let Some(id) = self.id {
            body["id"] = json!(id);
            body["status"] = json!("failed");
        }
        (self.status, Json(body)).into_response()
    }
}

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

#[tokio::main]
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
