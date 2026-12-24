//! Shared HTTP API error type and conversions from domain/repository errors.

use crate::{
    account::AccountError,
    ai_search::AiSearchError,
    platforms::{
        pinterest::{client::PinterestApiError, oauth::PinterestSyncError},
        x::{client::XApiError, importer::XSyncError},
    },
    repositories::collections::RepoError,
};
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use serde_json::json;
use uuid::Uuid;

/// Error details serialized into an HTTP error response.
#[derive(Debug)]
pub(crate) struct ApiError {
    pub(crate) status: StatusCode,
    pub(crate) id: Option<Uuid>,
    pub(crate) conflicting_collection: Option<String>,
    pub(crate) next_manual_sync_at: Option<DateTime<Utc>>,
    pub(crate) message: String,
}

impl ApiError {
    /// Creates an error response with a status code and message.
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            id: None,
            conflicting_collection: None,
            next_manual_sync_at: None,
            message: message.into(),
        }
    }

    /// Creates an error response tied to a failed import batch.
    pub(crate) fn for_batch(status: StatusCode, id: Uuid, message: impl Into<String>) -> Self {
        Self {
            status,
            id: Some(id),
            conflicting_collection: None,
            next_manual_sync_at: None,
            message: message.into(),
        }
    }
}

impl From<XSyncError> for ApiError {
    fn from(error: XSyncError) -> Self {
        match error {
            XSyncError::NotConnected => Self::new(StatusCode::NOT_FOUND, error.to_string()),
            XSyncError::ReauthRequired(_) => Self::new(StatusCode::UNAUTHORIZED, error.to_string()),
            XSyncError::AlreadyInProgress => Self::new(StatusCode::CONFLICT, error.to_string()),
            XSyncError::CooldownActive {
                next_manual_sync_at,
            } => Self {
                status: StatusCode::TOO_MANY_REQUESTS,
                id: None,
                conflicting_collection: None,
                next_manual_sync_at: Some(next_manual_sync_at),
                message: format!(
                    "Manual X sync is limited to once every 24 hours. Try again after {}.",
                    next_manual_sync_at.to_rfc3339()
                ),
            },
            XSyncError::InvalidOAuthState => Self::new(StatusCode::BAD_REQUEST, error.to_string()),
            XSyncError::Api(api_err) => match api_err {
                XApiError::RateLimited { .. } => {
                    Self::new(StatusCode::TOO_MANY_REQUESTS, api_err.to_string())
                }
                XApiError::Unauthorized(_) | XApiError::InvalidGrant(_) => {
                    Self::new(StatusCode::UNAUTHORIZED, api_err.to_string())
                }
                XApiError::Forbidden(_) => Self::new(StatusCode::FORBIDDEN, api_err.to_string()),
                XApiError::Upstream { .. } | XApiError::Network(_) => {
                    Self::new(StatusCode::BAD_GATEWAY, api_err.to_string())
                }
            },
            XSyncError::Crypto(msg) => {
                tracing::error!(error = %msg, "X token crypto failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal credential decryption error",
                )
            }
            XSyncError::Database(db_err) => {
                tracing::error!(error = %db_err, "X integration database failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

impl From<PinterestSyncError> for ApiError {
    fn from(error: PinterestSyncError) -> Self {
        match error {
            PinterestSyncError::NotConnected => Self::new(StatusCode::NOT_FOUND, error.to_string()),
            PinterestSyncError::ReauthRequired(_) => {
                Self::new(StatusCode::UNAUTHORIZED, error.to_string())
            }
            PinterestSyncError::AlreadyInProgress => {
                Self::new(StatusCode::CONFLICT, error.to_string())
            }
            PinterestSyncError::CooldownActive {
                next_manual_sync_at,
                cooldown_hours,
            } => Self {
                status: StatusCode::TOO_MANY_REQUESTS,
                id: None,
                conflicting_collection: None,
                next_manual_sync_at: Some(next_manual_sync_at),
                message: format!(
                    "Manual Pinterest sync is limited to once every {cooldown_hours}h. Try again after {}.",
                    next_manual_sync_at.to_rfc3339()
                ),
            },
            PinterestSyncError::InvalidOAuthState => {
                Self::new(StatusCode::BAD_REQUEST, error.to_string())
            }
            PinterestSyncError::Api(api_err) => match api_err {
                PinterestApiError::RateLimited { .. } => {
                    Self::new(StatusCode::TOO_MANY_REQUESTS, api_err.to_string())
                }
                PinterestApiError::Unauthorized(_) | PinterestApiError::InvalidGrant(_) => {
                    Self::new(StatusCode::UNAUTHORIZED, api_err.to_string())
                }
                PinterestApiError::Forbidden(_) => {
                    Self::new(StatusCode::FORBIDDEN, api_err.to_string())
                }
                PinterestApiError::Upstream { .. } | PinterestApiError::Network(_) => {
                    Self::new(StatusCode::BAD_GATEWAY, api_err.to_string())
                }
            },
            PinterestSyncError::Crypto(msg) => {
                tracing::error!(error = %msg, "Pinterest token crypto failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal credential decryption error",
                )
            }
            PinterestSyncError::Database(db_err) => {
                tracing::error!(error = %db_err, "Pinterest integration database failure");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

impl From<AiSearchError> for ApiError {
    fn from(error: AiSearchError) -> Self {
        match error {
            AiSearchError::RateLimited => {
                Self::new(StatusCode::TOO_MANY_REQUESTS, error.to_string())
            }
            AiSearchError::ServiceUnavailable(detail) => {
                tracing::warn!(error = %detail, "Gemini AI search temporarily unavailable");
                Self::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Gemini is experiencing temporary high demand. Please try again in a moment.",
                )
            }
            AiSearchError::Timeout(detail) => {
                tracing::warn!(error = %detail, "Gemini AI search timed out");
                Self::new(
                    StatusCode::GATEWAY_TIMEOUT,
                    "AI search timed out while waiting on Gemini. Please try again.",
                )
            }
            AiSearchError::Unauthorized(detail) => {
                tracing::error!(error = %detail, "Gemini AI search rejected API credentials");
                Self::new(
                    StatusCode::BAD_GATEWAY,
                    "AI search could not authenticate with Gemini. Check GEMINI_API_KEY and its API restrictions.",
                )
            }
            AiSearchError::Upstream(detail) => {
                tracing::error!(error = %detail, "Gemini AI search upstream error");
                Self::new(
                    StatusCode::BAD_GATEWAY,
                    "AI search failed while talking to Gemini. Please try again.",
                )
            }
            AiSearchError::InvalidResponse(detail) => {
                tracing::error!(error = %detail, "Gemini AI search returned invalid response");
                Self::new(
                    StatusCode::BAD_GATEWAY,
                    "AI search received an unexpected response. Please try again.",
                )
            }
            AiSearchError::Network(detail) => {
                tracing::error!(error = %detail, "Gemini AI search network error");
                Self::new(
                    StatusCode::BAD_GATEWAY,
                    "Could not reach Gemini for AI search. Please try again.",
                )
            }
        }
    }
}

impl From<AccountError> for ApiError {
    fn from(error: AccountError) -> Self {
        if let AccountError::Database(ref db_err) = error {
            tracing::error!(error = %db_err, "Account database operation failed");
        }
        Self::new(error.status_code(), error.client_message())
    }
}

impl From<RepoError> for ApiError {
    fn from(error: RepoError) -> Self {
        match error {
            RepoError::BadRequest(message) => Self::new(StatusCode::BAD_REQUEST, message),
            RepoError::Forbidden(message) => Self::new(StatusCode::FORBIDDEN, message),
            RepoError::NotFound(message) => Self::new(StatusCode::NOT_FOUND, message),
            RepoError::Conflict {
                message,
                conflicting_collection,
            } => Self {
                status: StatusCode::CONFLICT,
                id: None,
                conflicting_collection,
                next_manual_sync_at: None,
                message,
            },
            RepoError::Database(error) => {
                tracing::error!(error = %error, "Database operation failed");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
    }
}

impl IntoResponse for ApiError {
    /// Converts the error into its configured status code and JSON body.
    fn into_response(self) -> Response {
        if self.status.is_server_error() {
            tracing::error!(
                status = self.status.as_u16(),
                batch_id = ?self.id,
                error = %self.message,
                "Returning server error response"
            );
        } else {
            tracing::warn!(
                status = self.status.as_u16(),
                batch_id = ?self.id,
                conflicting_collection = ?self.conflicting_collection,
                error = %self.message,
                "Returning client error response"
            );
        }
        let mut body = json!({ "error": self.message });
        if let Some(id) = self.id {
            body["id"] = json!(id);
            body["status"] = json!("failed");
        }
        if let Some(conflicting_collection) = self.conflicting_collection {
            body["conflicting_collection"] = json!(conflicting_collection);
        }
        if let Some(next_manual_sync_at) = self.next_manual_sync_at {
            body["next_manual_sync_at"] = json!(next_manual_sync_at);
        }
        (self.status, Json(body)).into_response()
    }
}
