//! Shared HTTP API error type and conversions from domain/repository errors.

use crate::{
    account::AccountError,
    ai_search::AiSearchError,
    billing::BillingError,
    platforms::x::{client::XApiError, importer::XSyncError},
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

/// Boxed inner error payload so `Result<T, ApiError>` stays pointer-sized across all Axum routes.
#[derive(Debug)]
pub(crate) struct ApiErrorInner {
    pub(crate) status: StatusCode,
    pub(crate) id: Option<Uuid>,
    pub(crate) conflicting_collection: Option<String>,
    pub(crate) next_manual_sync_at: Option<DateTime<Utc>>,
    pub(crate) code: Option<String>,
    pub(crate) feature: Option<String>,
    pub(crate) management_platform: Option<String>,
    pub(crate) message: String,
}

/// Error details serialized into an HTTP error response.
#[derive(Debug)]
pub(crate) struct ApiError(Box<ApiErrorInner>);

impl std::ops::Deref for ApiError {
    type Target = ApiErrorInner;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl ApiError {
    /// Creates an error response with a status code and message.
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(Box::new(ApiErrorInner {
            status,
            id: None,
            conflicting_collection: None,
            next_manual_sync_at: None,
            code: None,
            feature: None,
            management_platform: None,
            message: message.into(),
        }))
    }

    /// Creates an error response tied to a failed import batch.
    pub(crate) fn for_batch(status: StatusCode, id: Uuid, message: impl Into<String>) -> Self {
        Self(Box::new(ApiErrorInner {
            status,
            id: Some(id),
            conflicting_collection: None,
            next_manual_sync_at: None,
            code: None,
            feature: None,
            management_platform: None,
            message: message.into(),
        }))
    }

    /// Creates a structured billing/entitlement error response with machine-readable metadata.
    pub(crate) fn with_code(
        status: StatusCode,
        code: impl Into<String>,
        feature: Option<&str>,
        management_platform: Option<&str>,
        message: impl Into<String>,
    ) -> Self {
        Self(Box::new(ApiErrorInner {
            status,
            id: None,
            conflicting_collection: None,
            next_manual_sync_at: None,
            code: Some(code.into()),
            feature: feature.map(str::to_owned),
            management_platform: management_platform.map(str::to_owned),
            message: message.into(),
        }))
    }
}

impl From<XSyncError> for ApiError {
    fn from(error: XSyncError) -> Self {
        match error {
            XSyncError::NotConnected => Self::new(StatusCode::NOT_FOUND, error.to_string()),
            XSyncError::ReauthRequired(_) => Self::new(StatusCode::UNAUTHORIZED, error.to_string()),
            XSyncError::AlreadyInProgress => Self::new(StatusCode::CONFLICT, error.to_string()),
            XSyncError::AccountAlreadyConnectedElsewhere(_) => {
                Self::new(StatusCode::CONFLICT, error.to_string())
            }
            XSyncError::CooldownActive {
                next_manual_sync_at,
            } => Self(Box::new(ApiErrorInner {
                status: StatusCode::TOO_MANY_REQUESTS,
                id: None,
                conflicting_collection: None,
                next_manual_sync_at: Some(next_manual_sync_at),
                code: None,
                feature: None,
                management_platform: None,
                message: format!(
                    "Manual X sync is limited to once every 24 hours. Try again after {}.",
                    next_manual_sync_at.to_rfc3339()
                ),
            })),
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

impl From<BillingError> for ApiError {
    fn from(error: BillingError) -> Self {
        match error {
            BillingError::BadRequest(message) => Self::new(StatusCode::BAD_REQUEST, message),
            BillingError::NotFound(message) => Self::with_code(
                StatusCode::NOT_FOUND,
                "billing_customer_not_found",
                None,
                None,
                message,
            ),
            BillingError::ProRequired { feature, message } => Self::with_code(
                StatusCode::PAYMENT_REQUIRED,
                "pro_required",
                Some(feature),
                None,
                message,
            ),
            BillingError::AiSearchLimitReached { is_pro, .. } => {
                let status = if is_pro {
                    StatusCode::TOO_MANY_REQUESTS
                } else {
                    StatusCode::PAYMENT_REQUIRED
                };
                Self::with_code(
                    status,
                    "ai_search_limit_reached",
                    Some("ai_search"),
                    None,
                    error.to_string(),
                )
            }
            BillingError::ManualCollectionLimitReached { .. } => Self::with_code(
                StatusCode::PAYMENT_REQUIRED,
                "manual_collection_limit_reached",
                Some("manual_collections"),
                None,
                error.to_string(),
            ),
            BillingError::ManagedOnOtherPlatform { platform } => Self::with_code(
                StatusCode::CONFLICT,
                "managed_on_other_platform",
                None,
                Some(platform.as_str()),
                error.to_string(),
            ),
            BillingError::AlreadySubscribed => Self::with_code(
                StatusCode::CONFLICT,
                "already_subscribed",
                None,
                Some("web"),
                error.to_string(),
            ),
            BillingError::ProviderUnavailable(message) => {
                Self::new(StatusCode::SERVICE_UNAVAILABLE, message)
            }
            BillingError::InvalidWebhookSignature(message) => {
                Self::new(StatusCode::UNAUTHORIZED, message)
            }
            BillingError::ProviderNetwork { provider, detail } => {
                tracing::error!(provider, error = %detail, "Billing provider network failure");
                Self::new(
                    StatusCode::BAD_GATEWAY,
                    "Could not reach our billing provider. Please try again shortly.",
                )
            }
            BillingError::ProviderUpstream {
                provider,
                status,
                detail,
            } => {
                tracing::error!(
                    provider,
                    upstream_status = status,
                    error = %detail,
                    "Billing provider upstream error"
                );
                // Preserve user-facing message when cancelling a subscription during account deletion.
                let client_message = if detail.contains("Your account was not deleted") {
                    detail
                } else {
                    "Billing provider returned an error. Please try again shortly.".to_owned()
                };
                Self::new(StatusCode::BAD_GATEWAY, client_message)
            }
            BillingError::Database(db_err) => {
                tracing::error!(error = %db_err, "Billing database operation failed");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error",
                )
            }
        }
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
            } => Self(Box::new(ApiErrorInner {
                status: StatusCode::CONFLICT,
                id: None,
                conflicting_collection,
                next_manual_sync_at: None,
                code: None,
                feature: None,
                management_platform: None,
                message,
            })),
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
        let inner = self.0;
        if inner.status.is_server_error() {
            tracing::error!(
                status = inner.status.as_u16(),
                batch_id = ?inner.id,
                code = ?inner.code,
                feature = ?inner.feature,
                error = %inner.message,
                "Returning server error response"
            );
        } else {
            tracing::warn!(
                status = inner.status.as_u16(),
                batch_id = ?inner.id,
                conflicting_collection = ?inner.conflicting_collection,
                code = ?inner.code,
                feature = ?inner.feature,
                management_platform = ?inner.management_platform,
                error = %inner.message,
                "Returning client error response"
            );
        }
        let mut body = json!({ "error": inner.message });
        if let Some(id) = inner.id {
            body["id"] = json!(id);
            body["status"] = json!("failed");
        }
        if let Some(conflicting_collection) = inner.conflicting_collection {
            body["conflicting_collection"] = json!(conflicting_collection);
        }
        if let Some(next_manual_sync_at) = inner.next_manual_sync_at {
            body["next_manual_sync_at"] = json!(next_manual_sync_at);
        }
        if let Some(code) = inner.code {
            body["code"] = json!(code);
        }
        if let Some(feature) = inner.feature {
            body["feature"] = json!(feature);
        }
        if let Some(management_platform) = inner.management_platform {
            body["management_platform"] = json!(management_platform);
        }
        (inner.status, Json(body)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_billing_not_found_to_404_instead_of_502() {
        let err = ApiError::from(BillingError::NotFound(
            "No web billing account found yet.".to_owned(),
        ));
        assert_eq!(err.status, StatusCode::NOT_FOUND);
        assert_eq!(err.code.as_deref(), Some("billing_customer_not_found"));
    }
}
