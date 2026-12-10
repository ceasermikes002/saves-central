//! Library-wide saved-item listing and cross-platform search handler.

use crate::{
    error::ApiError,
    repositories::saved_items::{
        self as saved_items_repo, LibraryItemsResponse, ListSavedItemsParams,
    },
    routes::{AppState, no_store_headers},
};
use axum::{
    Json,
    extract::{Query, State},
    http::HeaderMap,
};
use rs_auth::axum::extract::CurrentUser;
use serde::Deserialize;
use std::sync::Arc;

/// Query parameters for browsing and searching across all saved items.
#[derive(Deserialize, Default)]
pub(crate) struct ListItemsQuery {
    pub(crate) platform: Option<String>,
    pub(crate) collection_id: Option<String>,
    pub(crate) q: Option<String>,
    pub(crate) page: Option<i64>,
    pub(crate) per_page: Option<i64>,
    pub(crate) cursor: Option<String>,
}

/// Lists and searches saved items across all platforms for the signed-in user.
pub(crate) async fn list_items(
    State(state): State<Arc<AppState>>,
    CurrentUser { user, .. }: CurrentUser,
    Query(query): Query<ListItemsQuery>,
) -> Result<(HeaderMap, Json<LibraryItemsResponse>), ApiError> {
    let response = saved_items_repo::list_saved_items(
        &state.pool,
        user.id,
        ListSavedItemsParams {
            platform: query.platform,
            collection_id: query.collection_id,
            query: query.q,
            page: query.page,
            per_page: query.per_page,
            cursor: query.cursor,
        },
    )
    .await?;
    Ok((no_store_headers(), Json(response)))
}
