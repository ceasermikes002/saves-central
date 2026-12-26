//! Polar.sh REST API v1 client and Standard Webhooks HMAC-SHA256 verification.

use super::{
    BillingError, BillingPlan, BillingProviderKind, SubscriptionStatus,
    provider::{
        BillingCheckoutProvider, BillingSyncProvider, CheckoutInput, CheckoutSessionResult,
        NormalizedSubscription, PortalInput, PortalSessionResult, ProviderSyncOutcome,
    },
};
use crate::config::PolarConfig;
use axum::http::HeaderMap;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64_STANDARD};
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use reqwest::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::time::Duration;
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

/// Maximum allowed clock skew / replay window for Polar Standard Webhooks timestamps (5 minutes).
pub const WEBHOOK_TIMESTAMP_TOLERANCE_SECS: i64 = 300;

/// HTTP client for Polar REST API v1 (`checkouts`, `customer-sessions`, `customers`, `subscriptions`).
#[derive(Clone)]
pub struct PolarClient {
    http: reqwest::Client,
    config: PolarConfig,
}

impl PolarClient {
    /// Builds a configured Polar API client with a bounded timeout and Bearer authorization.
    pub fn new(config: PolarConfig) -> Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent("saves-central-backend/0.1")
            .build()?;
        Ok(Self { http, config })
    }

    pub fn config(&self) -> &PolarConfig {
        &self.config
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.config.api_base_url)
    }

    async fn send_json<T: for<'de> Deserialize<'de>>(
        &self,
        request: reqwest::RequestBuilder,
        action: &'static str,
    ) -> Result<T, BillingError> {
        let response = request
            .bearer_auth(&self.config.access_token)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "polar",
                detail: format!("{action}: {error}"),
            })?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "polar",
                detail: format!("{action} read body: {error}"),
            })?;

        if !status.is_success() {
            return Err(BillingError::ProviderUpstream {
                provider: "polar",
                status: status.as_u16(),
                detail: format!("{action} failed with HTTP {}: {}", status.as_u16(), truncate_detail(&body)),
            });
        }

        serde_json::from_str(&body).map_err(|error| BillingError::ProviderUpstream {
            provider: "polar",
            status: status.as_u16(),
            detail: format!("{action} returned unexpected JSON: {error}"),
        })
    }
}

#[derive(Deserialize)]
struct PolarCheckoutResponse {
    id: String,
    url: String,
}

#[derive(Deserialize)]
struct PolarCustomerSessionResponse {
    customer_portal_url: String,
}

#[derive(Deserialize)]
struct PolarCustomerStateResponse {
    id: String,
    #[serde(default)]
    active_subscriptions: Vec<PolarSubscriptionObject>,
}

impl BillingCheckoutProvider for PolarClient {
    async fn create_checkout(
        &self,
        input: &CheckoutInput,
    ) -> Result<CheckoutSessionResult, BillingError> {
        let mut payload = json!({
            "products": [self.config.product_id],
            "external_customer_id": input.user_id.to_string(),
            "customer_email": input.email,
            "success_url": input.success_url,
            "return_url": input.return_url,
            "metadata": {
                "user_id": input.user_id.to_string(),
            }
        });
        if let Some(name) = input.name.as_deref().filter(|value| !value.trim().is_empty()) {
            payload["customer_name"] = json!(name.trim());
        }
        if let Some(discount_id) = input.discount_id.as_deref() {
            payload["discount_id"] = json!(discount_id);
        }

        let response: PolarCheckoutResponse = self
            .send_json(
                self.http.post(self.url("/v1/checkouts/")).json(&payload),
                "create Polar checkout",
            )
            .await?;

        Ok(CheckoutSessionResult {
            checkout_id: response.id,
            checkout_url: response.url,
            provider: BillingProviderKind::Polar,
        })
    }

    async fn create_portal_session(
        &self,
        input: &PortalInput,
    ) -> Result<PortalSessionResult, BillingError> {
        let mut payload = if let Some(customer_id) = input.provider_customer_id.as_deref() {
            json!({ "customer_id": customer_id })
        } else {
            json!({ "external_customer_id": input.user_id.to_string() })
        };
        payload["return_url"] = json!(input.return_url);

        let response: PolarCustomerSessionResponse = self
            .send_json(
                self.http
                    .post(self.url("/v1/customer-sessions/"))
                    .json(&payload),
                "create Polar customer session",
            )
            .await?;

        Ok(PortalSessionResult {
            portal_url: response.customer_portal_url,
            provider: BillingProviderKind::Polar,
        })
    }

    async fn revoke_subscription(&self, provider_subscription_id: &str) -> Result<(), BillingError> {
        let encoded_id = url::form_urlencoded::byte_serialize(provider_subscription_id.as_bytes())
            .collect::<String>();
        let response = self
            .http
            .delete(self.url(&format!("/v1/subscriptions/{encoded_id}")))
            .bearer_auth(&self.config.access_token)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "polar",
                detail: format!("revoke Polar subscription: {error}"),
            })?;

        let status = response.status();
        // 404 means the subscription is already absent/revoked on Polar, so deletion is safe.
        if status.is_success() || status == StatusCode::NOT_FOUND {
            return Ok(());
        }

        let body = response.text().await.unwrap_or_default();
        Err(BillingError::ProviderUpstream {
            provider: "polar",
            status: status.as_u16(),
            detail: format!(
                "revoke Polar subscription failed with HTTP {}: {}",
                status.as_u16(),
                truncate_detail(&body)
            ),
        })
    }
}

impl BillingSyncProvider for PolarClient {
    async fn sync_customer_subscriptions(
        &self,
        user_id: i64,
    ) -> Result<ProviderSyncOutcome, BillingError> {
        let path = format!("/v1/customers/external/{user_id}/state");
        let response = self
            .http
            .get(self.url(&path))
            .bearer_auth(&self.config.access_token)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "polar",
                detail: format!("fetch Polar customer state: {error}"),
            })?;

        let status = response.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(ProviderSyncOutcome::default());
        }

        let body = response
            .text()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "polar",
                detail: format!("read Polar customer state: {error}"),
            })?;

        if !status.is_success() {
            return Err(BillingError::ProviderUpstream {
                provider: "polar",
                status: status.as_u16(),
                detail: format!(
                    "fetch Polar customer state failed with HTTP {}: {}",
                    status.as_u16(),
                    truncate_detail(&body)
                ),
            });
        }

        let raw: Value = serde_json::from_str(&body).map_err(|error| {
            BillingError::ProviderUpstream {
                provider: "polar",
                status: status.as_u16(),
                detail: format!("parse Polar customer state JSON: {error}"),
            }
        })?;
        let state: PolarCustomerStateResponse =
            serde_json::from_value(raw.clone()).map_err(|error| BillingError::ProviderUpstream {
                provider: "polar",
                status: status.as_u16(),
                detail: format!("decode Polar customer state: {error}"),
            })?;

        let subscriptions = state
            .active_subscriptions
            .into_iter()
            .map(|sub| normalize_polar_subscription(sub, Some(&state.id), None, Some(raw.clone())))
            .collect();

        Ok(ProviderSyncOutcome {
            provider_customer_id: Some(state.id),
            subscriptions,
        })
    }
}

/// Verified Standard Webhooks metadata extracted from a Polar webhook request.
#[derive(Debug, Clone)]
pub struct VerifiedPolarWebhookHeaders {
    pub webhook_id: String,
}

/// Verifies Polar Standard Webhooks HMAC-SHA256 headers (`webhook-id`, `webhook-timestamp`,
/// `webhook-signature`) against the exact raw request body.
///
/// Secret key derivation follows Polar's official conventions:
/// - `whsec_<base64>`: Standard Webhooks prefix — strip `whsec_` and base64-decode the key bytes.
/// - `polar_whs_...`: Polar signs using the literal UTF-8 bytes of the full secret string
///   (with a fallback check for base64-decoded remainder for post-Sept-2026 Standard Webhooks keys).
/// - Any other raw secret string: literal UTF-8 bytes.
pub fn verify_polar_webhook_signature(
    secret: &str,
    headers: &HeaderMap,
    raw_body: &[u8],
    now: DateTime<Utc>,
) -> Result<VerifiedPolarWebhookHeaders, BillingError> {
    let webhook_id = header_str(headers, "webhook-id")
        .ok_or_else(|| BillingError::InvalidWebhookSignature("Missing webhook-id header.".to_owned()))?;
    let webhook_timestamp = header_str(headers, "webhook-timestamp").ok_or_else(|| {
        BillingError::InvalidWebhookSignature("Missing webhook-timestamp header.".to_owned())
    })?;
    let webhook_signature = header_str(headers, "webhook-signature").ok_or_else(|| {
        BillingError::InvalidWebhookSignature("Missing webhook-signature header.".to_owned())
    })?;

    let timestamp: i64 = webhook_timestamp.parse().map_err(|_| {
        BillingError::InvalidWebhookSignature("Invalid webhook-timestamp header.".to_owned())
    })?;
    if (now.timestamp() - timestamp).abs() > WEBHOOK_TIMESTAMP_TOLERANCE_SECS {
        return Err(BillingError::InvalidWebhookSignature(
            "Webhook timestamp is outside the allowed 5-minute tolerance window.".to_owned(),
        ));
    }

    let key_candidates = derive_polar_hmac_keys(secret)?;

    let mut signed_payload =
        Vec::with_capacity(webhook_id.len() + webhook_timestamp.len() + raw_body.len() + 2);
    signed_payload.extend_from_slice(webhook_id.as_bytes());
    signed_payload.push(b'.');
    signed_payload.extend_from_slice(webhook_timestamp.as_bytes());
    signed_payload.push(b'.');
    signed_payload.extend_from_slice(raw_body);

    let expected_digests: Vec<Vec<u8>> = key_candidates
        .iter()
        .filter_map(|key| {
            let mut mac = HmacSha256::new_from_slice(key).ok()?;
            mac.update(&signed_payload);
            Some(mac.finalize().into_bytes().to_vec())
        })
        .collect();

    if expected_digests.is_empty() {
        return Err(BillingError::InvalidWebhookSignature(
            "Webhook signing secret is invalid.".to_owned(),
        ));
    }

    let mut matched = false;
    for token in webhook_signature.split_whitespace() {
        let Some((version, sig_b64)) = token.split_once(',') else {
            continue;
        };
        if version != "v1" {
            continue;
        }
        let Ok(received_bytes) = BASE64_STANDARD.decode(sig_b64.trim()) else {
            continue;
        };
        for expected in &expected_digests {
            if received_bytes.len() == expected.len()
                && bool::from(received_bytes.ct_eq(expected))
            {
                matched = true;
            }
        }
    }

    if !matched {
        return Err(BillingError::InvalidWebhookSignature(
            "Polar webhook signature verification failed.".to_owned(),
        ));
    }

    Ok(VerifiedPolarWebhookHeaders {
        webhook_id: webhook_id.to_owned(),
    })
}

fn derive_polar_hmac_keys(secret: &str) -> Result<Vec<Vec<u8>>, BillingError> {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return Err(BillingError::InvalidWebhookSignature(
            "Polar webhook secret is empty.".to_owned(),
        ));
    }

    if let Some(encoded) = trimmed.strip_prefix("whsec_") {
        let decoded = BASE64_STANDARD.decode(encoded).map_err(|_| {
            BillingError::InvalidWebhookSignature(
                "Invalid base64 in whsec_ webhook secret.".to_owned(),
            )
        })?;
        return Ok(vec![decoded]);
    }

    let mut keys = vec![trimmed.as_bytes().to_vec()];
    if let Some(remainder) = trimmed.strip_prefix("polar_whs_")
        && let Ok(decoded) = BASE64_STANDARD.decode(remainder)
        && decoded.len() >= 16
    {
        keys.push(decoded);
    }
    Ok(keys)
}

/// Parsed Polar webhook envelope mapped to an actionable subscription update or ignored event.
#[derive(Debug, Clone)]
pub struct ParsedPolarWebhookEvent {
    pub event_type: String,
    pub user_id: Option<i64>,
    pub provider_customer_id: Option<String>,
    pub subscriptions: Vec<NormalizedSubscription>,
    pub is_customer_state_snapshot: bool,
}

#[derive(Deserialize)]
struct PolarWebhookEnvelope {
    #[serde(rename = "type")]
    event_type: String,
    data: Value,
}

#[derive(Debug, Deserialize)]
struct PolarCustomerRef {
    id: Option<String>,
    external_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PolarDiscountRef {
    basis_points: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct PolarSubscriptionObject {
    id: String,
    #[serde(default)]
    status: String,
    product_id: Option<String>,
    customer_id: Option<String>,
    external_customer_id: Option<String>,
    customer: Option<PolarCustomerRef>,
    current_period_start: Option<DateTime<Utc>>,
    current_period_end: Option<DateTime<Utc>>,
    #[serde(default)]
    cancel_at_period_end: bool,
    ended_at: Option<DateTime<Utc>>,
    discount: Option<PolarDiscountRef>,
    metadata: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct PolarCustomerStateEventData {
    id: Option<String>,
    external_id: Option<String>,
    #[serde(default)]
    active_subscriptions: Vec<PolarSubscriptionObject>,
}

/// Parses a verified Polar webhook payload into normalized subscription updates.
pub fn parse_polar_webhook_event(raw_body: &[u8]) -> Result<ParsedPolarWebhookEvent, BillingError> {
    let raw_value: Value = serde_json::from_slice(raw_body)
        .map_err(|error| BillingError::BadRequest(format!("Invalid Polar webhook JSON: {error}")))?;
    let envelope: PolarWebhookEnvelope = serde_json::from_value(raw_value.clone())
        .map_err(|error| BillingError::BadRequest(format!("Malformed Polar webhook payload: {error}")))?;

    match envelope.event_type.as_str() {
        "subscription.created"
        | "subscription.updated"
        | "subscription.active"
        | "subscription.canceled"
        | "subscription.uncanceled"
        | "subscription.revoked" => {
            let sub: PolarSubscriptionObject =
                serde_json::from_value(envelope.data).map_err(|error| {
                    BillingError::BadRequest(format!(
                        "Malformed Polar subscription webhook payload: {error}"
                    ))
                })?;

            let user_id = extract_polar_user_id(&sub);
            let provider_customer_id = sub
                .customer_id
                .clone()
                .or_else(|| sub.customer.as_ref().and_then(|c| c.id.clone()));
            let normalized = normalize_polar_subscription(
                sub,
                provider_customer_id.as_deref(),
                Some(envelope.event_type.as_str()),
                Some(raw_value),
            );

            Ok(ParsedPolarWebhookEvent {
                event_type: envelope.event_type,
                user_id,
                provider_customer_id,
                subscriptions: vec![normalized],
                is_customer_state_snapshot: false,
            })
        }
        "customer.state_changed" => {
            let state: PolarCustomerStateEventData =
                serde_json::from_value(envelope.data).map_err(|error| {
                    BillingError::BadRequest(format!(
                        "Malformed Polar customer.state_changed payload: {error}"
                    ))
                })?;
            let user_id = state
                .external_id
                .as_deref()
                .and_then(|value| value.trim().parse::<i64>().ok());
            let provider_customer_id = state.id.clone();
            let subscriptions = state
                .active_subscriptions
                .into_iter()
                .map(|sub| {
                    normalize_polar_subscription(
                        sub,
                        provider_customer_id.as_deref(),
                        None,
                        Some(raw_value.clone()),
                    )
                })
                .collect();

            Ok(ParsedPolarWebhookEvent {
                event_type: envelope.event_type,
                user_id,
                provider_customer_id,
                subscriptions,
                is_customer_state_snapshot: true,
            })
        }
        _ => Ok(ParsedPolarWebhookEvent {
            event_type: envelope.event_type,
            user_id: None,
            provider_customer_id: None,
            subscriptions: Vec::new(),
            is_customer_state_snapshot: false,
        }),
    }
}

fn extract_polar_user_id(sub: &PolarSubscriptionObject) -> Option<i64> {
    if let Some(id) = sub
        .customer
        .as_ref()
        .and_then(|c| c.external_id.as_deref())
        .and_then(parse_user_id_str)
    {
        return Some(id);
    }
    if let Some(id) = sub
        .external_customer_id
        .as_deref()
        .and_then(parse_user_id_str)
    {
        return Some(id);
    }
    if let Some(meta) = sub.metadata.as_ref().and_then(|v| v.as_object())
        && let Some(raw_uid) = meta.get("user_id")
    {
        if let Some(num) = raw_uid.as_i64() {
            return Some(num);
        }
        if let Some(s) = raw_uid.as_str().and_then(parse_user_id_str) {
            return Some(s);
        }
    }
    None
}

fn parse_user_id_str(raw: &str) -> Option<i64> {
    raw.trim().parse::<i64>().ok().filter(|id| *id > 0)
}

fn normalize_polar_subscription(
    sub: PolarSubscriptionObject,
    fallback_customer_id: Option<&str>,
    event_type: Option<&str>,
    raw_payload: Option<Value>,
) -> NormalizedSubscription {
    let is_revoked = event_type == Some("subscription.revoked");
    let status = if is_revoked {
        SubscriptionStatus::Expired
    } else {
        map_polar_status(&sub.status)
    };

    let current_period_end = if is_revoked {
        sub.ended_at.or(Some(Utc::now()))
    } else {
        sub.current_period_end
    };

    let cancel_at_period_end =
        sub.cancel_at_period_end || matches!(status, SubscriptionStatus::Canceled | SubscriptionStatus::Expired);

    let discount_percent = sub
        .discount
        .as_ref()
        .and_then(|discount| discount.basis_points)
        .map(|bp| (bp / 100).clamp(0, 100));

    let provider_customer_id = sub
        .customer_id
        .or_else(|| sub.customer.and_then(|c| c.id))
        .or_else(|| fallback_customer_id.map(str::to_owned));

    NormalizedSubscription {
        provider: BillingProviderKind::Polar,
        provider_subscription_id: sub.id,
        provider_customer_id,
        product_id: sub.product_id,
        plan: BillingPlan::Pro,
        status,
        current_period_start: sub.current_period_start,
        current_period_end,
        cancel_at_period_end,
        discount_percent,
        discount_ends_at: None,
        raw_payload,
    }
}

fn map_polar_status(raw: &str) -> SubscriptionStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "active" => SubscriptionStatus::Active,
        "trialing" => SubscriptionStatus::Trialing,
        "past_due" | "unpaid" => SubscriptionStatus::PastDue,
        "canceled" | "cancelled" => SubscriptionStatus::Canceled,
        "incomplete" | "incomplete_expired" | "revoked" | "expired" => SubscriptionStatus::Expired,
        _ => SubscriptionStatus::Active,
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn truncate_detail(body: &str) -> String {
    const MAX_LEN: usize = 300;
    let trimmed = body.trim();
    if trimmed.len() <= MAX_LEN {
        trimmed.to_owned()
    } else {
        format!("{}...", &trimmed[..MAX_LEN])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn sign_standard_webhook(key: &[u8], id: &str, timestamp: i64, body: &[u8]) -> String {
        let mut mac = HmacSha256::new_from_slice(key).unwrap();
        mac.update(id.as_bytes());
        mac.update(b".");
        mac.update(timestamp.to_string().as_bytes());
        mac.update(b".");
        mac.update(body);
        format!("v1,{}", BASE64_STANDARD.encode(mac.finalize().into_bytes()))
    }

    fn build_headers(id: &str, ts: i64, sig: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("webhook-id", HeaderValue::from_str(id).unwrap());
        headers.insert(
            "webhook-timestamp",
            HeaderValue::from_str(&ts.to_string()).unwrap(),
        );
        headers.insert("webhook-signature", HeaderValue::from_str(sig).unwrap());
        headers
    }

    #[test]
    fn verifies_polar_whs_literal_utf8_secret() {
        let secret = "polar_whs_test_secret_value_1234567890";
        let now = Utc::now();
        let ts = now.timestamp();
        let body = br#"{"type":"subscription.active","data":{}}"#;
        let sig = sign_standard_webhook(secret.as_bytes(), "msg_123", ts, body);
        let headers = build_headers("msg_123", ts, &sig);

        let verified = verify_polar_webhook_signature(secret, &headers, body, now)
            .expect("polar_whs_ signature should verify");
        assert_eq!(verified.webhook_id, "msg_123");
    }

    #[tokio::test]
    async fn polar_client_checkout_portal_sync_and_revoke_roundtrip() {
        use axum::{Json, Router, extract::Path, routing::{delete, get, post}};

        let app = Router::new()
            .route(
                "/v1/checkouts/",
                post(|Json(body): Json<Value>| async move {
                    assert_eq!(body["products"][0], "prod_pro");
                    assert_eq!(body["external_customer_id"], "42");
                    assert_eq!(body["discount_id"], "disc_early");
                    (
                        axum::http::StatusCode::CREATED,
                        Json(json!({
                            "id": "chk_1",
                            "url": "https://checkout.polar.sh/chk_1"
                        })),
                    )
                }),
            )
            .route(
                "/v1/customer-sessions/",
                post(|Json(body): Json<Value>| async move {
                    assert_eq!(body["customer_id"], "cust_1");
                    (
                        axum::http::StatusCode::CREATED,
                        Json(json!({
                            "id": "cs_1",
                            "customer_portal_url": "https://polar.sh/portal/cs_1"
                        })),
                    )
                }),
            )
            .route(
                "/v1/customers/external/{external_id}/state",
                get(|Path(ext_id): Path<String>| async move {
                    assert_eq!(ext_id, "42");
                    (
                        axum::http::StatusCode::OK,
                        Json(json!({
                            "id": "cust_1",
                            "active_subscriptions": [{
                                "id": "sub_1",
                                "status": "active",
                                "product_id": "prod_pro",
                                "cancel_at_period_end": false
                            }]
                        })),
                    )
                }),
            )
            .route(
                "/v1/subscriptions/{id}",
                delete(|Path(id): Path<String>| async move {
                    assert_eq!(id, "sub_1");
                    axum::http::StatusCode::NO_CONTENT
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = PolarClient::new(PolarConfig {
            access_token: "polar_oat_test".to_owned(),
            product_id: "prod_pro".to_owned(),
            early_adopter_discount_id: Some("disc_early".to_owned()),
            api_base_url: format!("http://{addr}"),
            use_sandbox: true,
        })
        .unwrap();

        let checkout = client
            .create_checkout(&CheckoutInput {
                user_id: 42,
                email: "ada@example.com".to_owned(),
                name: Some("Ada".to_owned()),
                success_url: "https://saves.app/settings?billing=success".to_owned(),
                return_url: "https://saves.app/settings".to_owned(),
                discount_id: Some("disc_early".to_owned()),
            })
            .await
            .unwrap();
        assert_eq!(checkout.checkout_id, "chk_1");
        assert_eq!(checkout.provider, BillingProviderKind::Polar);

        let portal = client
            .create_portal_session(&PortalInput {
                user_id: 42,
                provider_customer_id: Some("cust_1".to_owned()),
                return_url: "https://saves.app/settings".to_owned(),
            })
            .await
            .unwrap();
        assert_eq!(portal.portal_url, "https://polar.sh/portal/cs_1");

        let sync = client.sync_customer_subscriptions(42).await.unwrap();
        assert_eq!(sync.provider_customer_id.as_deref(), Some("cust_1"));
        assert_eq!(sync.subscriptions.len(), 1);
        assert_eq!(sync.subscriptions[0].provider_subscription_id, "sub_1");

        client.revoke_subscription("sub_1").await.unwrap();
        server.abort();
    }

    #[test]
    fn verifies_standard_webhooks_whsec_base64_secret() {
        let raw_key = b"0123456789abcdef0123456789abcdef";
        let secret = format!("whsec_{}", BASE64_STANDARD.encode(raw_key));
        let now = Utc::now();
        let ts = now.timestamp();
        let body = br#"{"type":"subscription.created","data":{}}"#;
        let sig = sign_standard_webhook(raw_key, "msg_whsec", ts, body);
        let multi_sig = format!("v1,invalidbase64== {sig}");
        let headers = build_headers("msg_whsec", ts, &multi_sig);

        verify_polar_webhook_signature(&secret, &headers, body, now)
            .expect("whsec_ multi-signature header should verify");
    }

    #[test]
    fn rejects_stale_or_tampered_polar_webhooks() {
        let secret = "polar_whs_secret_abc";
        let now = Utc::now();
        let body = br#"{"type":"subscription.active"}"#;

        // Stale timestamp (older than 5 minutes).
        let stale_ts = now.timestamp() - 400;
        let stale_sig = sign_standard_webhook(secret.as_bytes(), "msg_old", stale_ts, body);
        let stale_headers = build_headers("msg_old", stale_ts, &stale_sig);
        assert!(verify_polar_webhook_signature(secret, &stale_headers, body, now).is_err());

        // Tampered body.
        let fresh_ts = now.timestamp();
        let valid_sig = sign_standard_webhook(secret.as_bytes(), "msg_ok", fresh_ts, body);
        let headers = build_headers("msg_ok", fresh_ts, &valid_sig);
        assert!(
            verify_polar_webhook_signature(secret, &headers, br#"{"type":"tampered"}"#, now)
                .is_err()
        );
    }

    #[test]
    fn parses_polar_subscription_webhook_events() {
        let payload = br#"{
            "type": "subscription.active",
            "data": {
                "id": "sub_polar_123",
                "status": "active",
                "product_id": "prod_pro",
                "customer_id": "cust_polar_1",
                "current_period_start": "2026-12-01T00:00:00Z",
                "current_period_end": "2027-01-01T00:00:00Z",
                "cancel_at_period_end": false,
                "discount": { "basis_points": 10000 },
                "customer": { "id": "cust_polar_1", "external_id": "42" }
            }
        }"#;

        let parsed = parse_polar_webhook_event(payload).expect("parse active event");
        assert_eq!(parsed.event_type, "subscription.active");
        assert_eq!(parsed.user_id, Some(42));
        assert_eq!(parsed.provider_customer_id.as_deref(), Some("cust_polar_1"));
        assert_eq!(parsed.subscriptions.len(), 1);
        let sub = &parsed.subscriptions[0];
        assert_eq!(sub.provider, BillingProviderKind::Polar);
        assert_eq!(sub.provider_subscription_id, "sub_polar_123");
        assert_eq!(sub.status, SubscriptionStatus::Active);
        assert_eq!(sub.discount_percent, Some(100));
        assert!(!sub.cancel_at_period_end);

        // Revoked event immediately expires access.
        let revoked_payload = br#"{
            "type": "subscription.revoked",
            "data": {
                "id": "sub_polar_123",
                "status": "canceled",
                "customer_id": "cust_polar_1",
                "ended_at": "2026-12-20T00:00:00Z",
                "metadata": { "user_id": "42" }
            }
        }"#;
        let revoked = parse_polar_webhook_event(revoked_payload).expect("parse revoked event");
        assert_eq!(revoked.user_id, Some(42));
        assert_eq!(revoked.subscriptions[0].status, SubscriptionStatus::Expired);
        assert!(revoked.subscriptions[0].cancel_at_period_end);
    }
}
