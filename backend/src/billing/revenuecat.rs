//! RevenueCat webhook verifier, event normalizer, and REST API v1 subscriber sync client.

use super::{
    BillingError, BillingPlan, BillingProviderKind, SubscriptionStatus,
    provider::{BillingSyncProvider, NormalizedSubscription, ProviderSyncOutcome},
};
use crate::config::RevenueCatConfig;
use axum::http::HeaderMap;
use chrono::{DateTime, TimeZone, Utc};
use hmac::{Hmac, Mac};
use reqwest::StatusCode;
use serde::Deserialize;
use serde_json::Value;
use sha2::Sha256;
use std::{collections::HashMap, time::Duration};
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

/// Maximum allowed clock skew for optional RevenueCat HMAC webhook signatures (5 minutes).
pub const REVENUECAT_HMAC_TOLERANCE_SECS: i64 = 300;

/// HTTP client for RevenueCat REST API v1 (`GET /v1/subscribers/{app_user_id}`).
#[derive(Clone)]
pub struct RevenueCatClient {
    http: reqwest::Client,
    config: RevenueCatConfig,
}

impl RevenueCatClient {
    /// Builds a configured RevenueCat client.
    pub fn new(config: RevenueCatConfig) -> Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent("saves-central-backend/0.1")
            .build()?;
        Ok(Self { http, config })
    }

    pub fn can_sync_via_api(&self) -> bool {
        self.config.api_key.is_some()
    }
}

#[derive(Deserialize)]
struct RcSubscriberResponse {
    subscriber: RcSubscriberObject,
}

#[derive(Deserialize)]
struct RcSubscriberObject {
    #[serde(default)]
    entitlements: HashMap<String, RcEntitlementObject>,
    #[serde(default)]
    subscriptions: HashMap<String, RcSubscriptionObject>,
}

#[derive(Deserialize)]
struct RcEntitlementObject {
    expires_date: Option<DateTime<Utc>>,
    product_identifier: Option<String>,
    purchase_date: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
struct RcSubscriptionObject {
    expires_date: Option<DateTime<Utc>>,
    purchase_date: Option<DateTime<Utc>>,
    original_purchase_date: Option<DateTime<Utc>>,
    store: Option<String>,
    store_transaction_id: Option<String>,
    unsubscribe_detected_at: Option<DateTime<Utc>>,
    billing_issues_detected_at: Option<DateTime<Utc>>,
    grace_period_expires_date: Option<DateTime<Utc>>,
    refunded_at: Option<DateTime<Utc>>,
    period_type: Option<String>,
}

#[derive(Deserialize)]
struct RcV2SubscriptionListResponse {
    #[serde(default)]
    items: Vec<RcV2SubscriptionItem>,
}

#[derive(Deserialize)]
struct RcV2SubscriptionItem {
    id: String,
    product_id: Option<String>,
    store: Option<String>,
    store_subscription_identifier: Option<String>,
    status: Option<String>,
    #[serde(default)]
    gives_access: Option<bool>,
    auto_renewal_status: Option<String>,
    starts_at: Option<i64>,
    current_period_starts_at: Option<i64>,
    current_period_ends_at: Option<i64>,
    entitlements: Option<RcV2EntitlementList>,
}

#[derive(Deserialize)]
struct RcV2EntitlementList {
    #[serde(default)]
    items: Vec<RcV2EntitlementRef>,
}

#[derive(Deserialize)]
struct RcV2EntitlementRef {
    id: Option<String>,
    lookup_key: Option<String>,
}

impl BillingSyncProvider for RevenueCatClient {
    async fn sync_customer_subscriptions(
        &self,
        user_id: i64,
    ) -> Result<ProviderSyncOutcome, BillingError> {
        let Some(api_key) = self.config.api_key.as_deref() else {
            return Ok(ProviderSyncOutcome::default());
        };

        if let Some(project_id) = self.config.project_id.as_deref() {
            return self
                .sync_v2_customer_subscriptions(api_key, project_id, user_id)
                .await;
        }

        let url = format!("{}/v1/subscribers/{user_id}", self.config.api_base_url);
        let response = self
            .http
            .get(&url)
            .bearer_auth(api_key)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "revenuecat",
                detail: format!("fetch RevenueCat subscriber: {error}"),
            })?;

        let status = response.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(ProviderSyncOutcome::default());
        }

        let body = response
            .text()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "revenuecat",
                detail: format!("read RevenueCat subscriber body: {error}"),
            })?;

        if !status.is_success() {
            return Err(BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!(
                    "fetch RevenueCat subscriber failed with HTTP {}: {}",
                    status.as_u16(),
                    truncate_detail(&body)
                ),
            });
        }

        let raw: Value = serde_json::from_str(&body).map_err(|error| {
            BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!("parse RevenueCat subscriber JSON: {error}"),
            }
        })?;
        let parsed: RcSubscriberResponse =
            serde_json::from_value(raw.clone()).map_err(|error| BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!("decode RevenueCat subscriber: {error}"),
            })?;

        let subscriptions = normalize_subscriber_subscriptions(
            user_id,
            &parsed.subscriber,
            &self.config.entitlement_id,
            self.config.allow_test_store,
            Utc::now(),
            raw,
        );

        Ok(ProviderSyncOutcome {
            provider_customer_id: Some(user_id.to_string()),
            subscriptions,
        })
    }
}

impl RevenueCatClient {
    /// Syncs subscriptions via RevenueCat REST API v2 using a `sk_...` v2 secret key and project ID.
    async fn sync_v2_customer_subscriptions(
        &self,
        api_key: &str,
        project_id: &str,
        user_id: i64,
    ) -> Result<ProviderSyncOutcome, BillingError> {
        let url = format!(
            "{}/v2/projects/{project_id}/customers/{user_id}/subscriptions",
            self.config.api_base_url
        );
        let response = self
            .http
            .get(&url)
            .bearer_auth(api_key)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "revenuecat",
                detail: format!("fetch RevenueCat v2 customer subscriptions: {error}"),
            })?;

        let status = response.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(ProviderSyncOutcome::default());
        }

        let body = response
            .text()
            .await
            .map_err(|error| BillingError::ProviderNetwork {
                provider: "revenuecat",
                detail: format!("read RevenueCat v2 customer subscriptions body: {error}"),
            })?;

        if !status.is_success() {
            return Err(BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!(
                    "fetch RevenueCat v2 customer subscriptions failed with HTTP {}: {}",
                    status.as_u16(),
                    truncate_detail(&body)
                ),
            });
        }

        let raw: Value = serde_json::from_str(&body).map_err(|error| {
            BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!("parse RevenueCat v2 subscriptions JSON: {error}"),
            }
        })?;
        let parsed: RcV2SubscriptionListResponse =
            serde_json::from_value(raw.clone()).map_err(|error| BillingError::ProviderUpstream {
                provider: "revenuecat",
                status: status.as_u16(),
                detail: format!("decode RevenueCat v2 subscriptions: {error}"),
            })?;

        let subscriptions = normalize_v2_subscriptions(
            user_id,
            parsed.items,
            &self.config.entitlement_id,
            self.config.allow_test_store,
            Utc::now(),
            raw,
        );

        Ok(ProviderSyncOutcome {
            provider_customer_id: Some(user_id.to_string()),
            subscriptions,
        })
    }
}

/// Verifies incoming RevenueCat webhook authenticity using constant-time comparison of the
/// `Authorization` header and, when configured, opt-in HMAC verification of
/// `X-RevenueCat-Webhook-Signature` (`t=<unix_ts>,v1=<hex_hmac_sha256>`).
pub fn verify_revenuecat_webhook(
    config: &RevenueCatConfig,
    headers: &HeaderMap,
    raw_body: &[u8],
    now: DateTime<Utc>,
) -> Result<(), BillingError> {
    let mut verified_any = false;

    if let Some(expected_auth) = config
        .webhook_auth_header
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let provided = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .ok_or_else(|| {
                BillingError::InvalidWebhookSignature("Missing Authorization header.".to_owned())
            })?;

        let exact_match = constant_time_str_eq(provided, expected_auth);
        let bearer_match = !expected_auth.starts_with("Bearer ")
            && provided
                .strip_prefix("Bearer ")
                .is_some_and(|token| constant_time_str_eq(token.trim(), expected_auth));

        if !exact_match && !bearer_match {
            return Err(BillingError::InvalidWebhookSignature(
                "RevenueCat webhook Authorization header mismatch.".to_owned(),
            ));
        }
        verified_any = true;
    }

    if let Some(signing_secret) = config
        .webhook_signing_secret
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        verify_revenuecat_hmac(signing_secret, headers, raw_body, now)?;
        verified_any = true;
    }

    if !verified_any {
        return Err(BillingError::ProviderUnavailable(
            "RevenueCat webhook verification is not configured.".to_owned(),
        ));
    }

    Ok(())
}

fn verify_revenuecat_hmac(
    signing_secret: &str,
    headers: &HeaderMap,
    raw_body: &[u8],
    now: DateTime<Utc>,
) -> Result<(), BillingError> {
    let sig_header = headers
        .get("x-revenuecat-webhook-signature")
        .or_else(|| headers.get("x-revenuecat-signature"))
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            BillingError::InvalidWebhookSignature(
                "Missing X-RevenueCat-Webhook-Signature header.".to_owned(),
            )
        })?;

    let mut timestamp_str: Option<&str> = None;
    let mut received_hex: Option<&str> = None;
    for part in sig_header.split(',') {
        let Some((key, value)) = part.trim().split_once('=') else {
            continue;
        };
        match key.trim() {
            "t" => timestamp_str = Some(value.trim()),
            "v1" => received_hex = Some(value.trim()),
            _ => {}
        }
    }

    let (Some(ts_raw), Some(sig_hex)) = (timestamp_str, received_hex) else {
        return Err(BillingError::InvalidWebhookSignature(
            "Malformed X-RevenueCat-Webhook-Signature header.".to_owned(),
        ));
    };

    let timestamp: i64 = ts_raw.parse().map_err(|_| {
        BillingError::InvalidWebhookSignature(
            "Invalid timestamp in X-RevenueCat-Webhook-Signature.".to_owned(),
        )
    })?;
    if (now.timestamp() - timestamp).abs() > REVENUECAT_HMAC_TOLERANCE_SECS {
        return Err(BillingError::InvalidWebhookSignature(
            "RevenueCat webhook signature timestamp is outside tolerance.".to_owned(),
        ));
    }

    let received_bytes = decode_hex(sig_hex).ok_or_else(|| {
        BillingError::InvalidWebhookSignature(
            "Invalid hex digest in X-RevenueCat-Webhook-Signature.".to_owned(),
        )
    })?;

    let mut mac = HmacSha256::new_from_slice(signing_secret.as_bytes()).map_err(|_| {
        BillingError::InvalidWebhookSignature("Invalid RevenueCat HMAC secret.".to_owned())
    })?;
    mac.update(ts_raw.as_bytes());
    mac.update(b".");
    mac.update(raw_body);
    let expected_bytes = mac.finalize().into_bytes();

    if received_bytes.len() != expected_bytes.len()
        || !bool::from(received_bytes.ct_eq(expected_bytes.as_slice()))
    {
        return Err(BillingError::InvalidWebhookSignature(
            "RevenueCat webhook HMAC verification failed.".to_owned(),
        ));
    }

    Ok(())
}

/// Parsed RevenueCat webhook event ready for idempotency recording and DB reconciliation.
#[derive(Debug, Clone)]
pub struct ParsedRevenueCatWebhookEvent {
    pub event_id: String,
    pub event_type: String,
    pub user_id: Option<i64>,
    pub transferred_from_user_ids: Vec<i64>,
    pub transferred_to_user_ids: Vec<i64>,
    pub transfer_provider: Option<BillingProviderKind>,
    pub subscription: Option<NormalizedSubscription>,
}

#[derive(Deserialize)]
struct RcWebhookPayload {
    event: RcWebhookEvent,
}

#[derive(Deserialize)]
struct RcWebhookEvent {
    id: String,
    #[serde(rename = "type")]
    event_type: String,
    app_user_id: Option<String>,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    transferred_from: Vec<String>,
    #[serde(default)]
    transferred_to: Vec<String>,
    product_id: Option<String>,
    entitlement_id: Option<String>,
    #[serde(default)]
    entitlement_ids: Option<Vec<String>>,
    store: Option<String>,
    period_type: Option<String>,
    event_timestamp_ms: Option<i64>,
    purchased_at_ms: Option<i64>,
    expiration_at_ms: Option<i64>,
    original_transaction_id: Option<String>,
    transaction_id: Option<String>,
    cancel_reason: Option<String>,
}

/// Parses and normalizes a RevenueCat v1 webhook payload into our unified subscription model.
pub fn parse_revenuecat_webhook_event(
    raw_body: &[u8],
    configured_entitlement_id: &str,
    allow_test_store: bool,
) -> Result<ParsedRevenueCatWebhookEvent, BillingError> {
    let raw_value: Value = serde_json::from_slice(raw_body).map_err(|error| {
        BillingError::BadRequest(format!("Invalid RevenueCat webhook JSON: {error}"))
    })?;
    let payload: RcWebhookPayload = serde_json::from_value(raw_value.clone()).map_err(|error| {
        BillingError::BadRequest(format!("Malformed RevenueCat webhook payload: {error}"))
    })?;

    let event = payload.event;
    let user_id = resolve_rc_user_id(event.app_user_id.as_deref(), &event.aliases);

    if event.event_type == "TEST" {
        return Ok(ParsedRevenueCatWebhookEvent {
            event_id: event.id,
            event_type: event.event_type,
            user_id,
            transferred_from_user_ids: Vec::new(),
            transferred_to_user_ids: Vec::new(),
            transfer_provider: None,
            subscription: None,
        });
    }

    if event.event_type == "TRANSFER" {
        // If `store` is present on a TRANSFER event, validate it against allowed stores so a
        // disallowed TEST_STORE transfer in production cannot revoke real App Store/Play access.
        let transfer_provider = match event.store.as_deref() {
            Some(store) => {
                let mapped = map_rc_store_to_provider_with_test_store(store, allow_test_store);
                if mapped.is_none() {
                    return Ok(ParsedRevenueCatWebhookEvent {
                        event_id: event.id,
                        event_type: event.event_type,
                        user_id: None,
                        transferred_from_user_ids: Vec::new(),
                        transferred_to_user_ids: Vec::new(),
                        transfer_provider: None,
                        subscription: None,
                    });
                }
                mapped
            }
            None => None,
        };
        let transferred_from_user_ids = collect_positive_user_ids(&event.transferred_from);
        let transferred_to_user_ids = collect_positive_user_ids(&event.transferred_to);
        let primary_user_id = transferred_to_user_ids
            .first()
            .copied()
            .or_else(|| transferred_from_user_ids.first().copied())
            .or(user_id);

        return Ok(ParsedRevenueCatWebhookEvent {
            event_id: event.id,
            event_type: event.event_type,
            user_id: primary_user_id,
            transferred_from_user_ids,
            transferred_to_user_ids,
            transfer_provider,
            subscription: None,
        });
    }

    // Ignore events for unrelated entitlements when entitlement IDs are explicitly listed.
    if !matches_configured_entitlement(
        event.entitlement_id.as_deref(),
        event.entitlement_ids.as_deref(),
        configured_entitlement_id,
    ) {
        return Ok(ParsedRevenueCatWebhookEvent {
            event_id: event.id,
            event_type: event.event_type,
            user_id,
            transferred_from_user_ids: Vec::new(),
            transferred_to_user_ids: Vec::new(),
            transfer_provider: None,
            subscription: None,
        });
    }

    let Some(provider) = event
        .store
        .as_deref()
        .and_then(|store| map_rc_store_to_provider_with_test_store(store, allow_test_store))
    else {
        return Ok(ParsedRevenueCatWebhookEvent {
            event_id: event.id,
            event_type: event.event_type,
            user_id,
            transferred_from_user_ids: Vec::new(),
            transferred_to_user_ids: Vec::new(),
            transfer_provider: None,
            subscription: None,
        });
    };

    let mut is_terminal_revocation = false;
    let (status, cancel_at_period_end) = match event.event_type.as_str() {
        "INITIAL_PURCHASE"
        | "RENEWAL"
        | "PRODUCT_CHANGE"
        | "UNCANCELLATION"
        | "NON_RENEWING_PURCHASE"
        | "SUBSCRIPTION_EXTENDED"
        | "TEMPORARY_ENTITLEMENT_GRANT" => {
            let status = if event
                .period_type
                .as_deref()
                .is_some_and(|p| p.eq_ignore_ascii_case("TRIAL"))
            {
                SubscriptionStatus::Trialing
            } else {
                SubscriptionStatus::Active
            };
            (status, false)
        }
        "CANCELLATION" => {
            // Refunds / customer-support revocations terminate access immediately; ordinary
            // user cancellations disable auto-renewal while preserving access until period end.
            let is_refund = event
                .cancel_reason
                .as_deref()
                .is_some_and(|reason| reason.eq_ignore_ascii_case("CUSTOMER_SUPPORT"));
            is_terminal_revocation = is_refund;
            let status = if is_refund {
                SubscriptionStatus::Expired
            } else {
                SubscriptionStatus::Canceled
            };
            (status, true)
        }
        "BILLING_ISSUE" => (SubscriptionStatus::PastDue, false),
        "EXPIRATION" | "SUBSCRIPTION_PAUSED" => (SubscriptionStatus::Expired, true),
        _ => {
            return Ok(ParsedRevenueCatWebhookEvent {
                event_id: event.id,
                event_type: event.event_type,
                user_id,
                transferred_from_user_ids: Vec::new(),
                transferred_to_user_ids: Vec::new(),
                transfer_provider: None,
                subscription: None,
            });
        }
    };

    let provider_subscription_id = event
        .original_transaction_id
        .or(event.transaction_id)
        .or_else(|| {
            let uid = user_id.map(|id| id.to_string()).unwrap_or_else(|| "unknown".to_owned());
            let prod = event.product_id.as_deref().unwrap_or("pro");
            Some(format!("rc-{uid}-{prod}"))
        })
        .unwrap_or_else(|| format!("rc-event-{}", event.id));

    let current_period_start = event.purchased_at_ms.and_then(ms_to_datetime);
    let current_period_end = event.expiration_at_ms.and_then(ms_to_datetime);
    let event_timestamp = event
        .event_timestamp_ms
        .and_then(ms_to_datetime)
        .or(current_period_start);

    let subscription = NormalizedSubscription {
        provider,
        provider_subscription_id,
        provider_customer_id: event.app_user_id.or_else(|| user_id.map(|id| id.to_string())),
        product_id: event.product_id,
        plan: BillingPlan::Pro,
        status,
        current_period_start,
        current_period_end,
        cancel_at_period_end,
        discount_percent: None,
        discount_ends_at: None,
        raw_payload: Some(raw_value),
        event_timestamp,
        is_terminal_revocation,
        is_authoritative_sync: false,
    };

    Ok(ParsedRevenueCatWebhookEvent {
        event_id: event.id,
        event_type: event.event_type,
        user_id,
        transferred_from_user_ids: Vec::new(),
        transferred_to_user_ids: Vec::new(),
        transfer_provider: None,
        subscription: Some(subscription),
    })
}

fn normalize_subscriber_subscriptions(
    user_id: i64,
    subscriber: &RcSubscriberObject,
    entitlement_id: &str,
    allow_test_store: bool,
    now: DateTime<Utc>,
    raw: Value,
) -> Vec<NormalizedSubscription> {
    let entitlement = subscriber.entitlements.get(entitlement_id);
    let entitlement_product = entitlement.and_then(|ent| ent.product_identifier.as_deref());

    let mut results = Vec::new();
    for (product_id, sub) in &subscriber.subscriptions {
        if let Some(target_product) = entitlement_product
            && product_id != target_product
        {
            continue;
        }
        let Some(provider) = sub
            .store
            .as_deref()
            .and_then(|store| map_rc_store_to_provider_with_test_store(store, allow_test_store))
        else {
            continue;
        };

        let expires_at = sub
            .grace_period_expires_date
            .or(sub.expires_date)
            .or_else(|| entitlement.and_then(|ent| ent.expires_date));
        let is_expired = sub.refunded_at.is_some()
            || expires_at.is_some_and(|exp| exp <= now);
        let cancel_at_period_end = sub.unsubscribe_detected_at.is_some() || is_expired;

        let status = if is_expired {
            SubscriptionStatus::Expired
        } else if sub.billing_issues_detected_at.is_some() {
            SubscriptionStatus::PastDue
        } else if sub.unsubscribe_detected_at.is_some() {
            SubscriptionStatus::Canceled
        } else if sub
            .period_type
            .as_deref()
            .is_some_and(|p| p.eq_ignore_ascii_case("trial"))
        {
            SubscriptionStatus::Trialing
        } else {
            SubscriptionStatus::Active
        };

        let provider_subscription_id = sub
            .store_transaction_id
            .clone()
            .filter(|id| !id.trim().is_empty())
            .unwrap_or_else(|| format!("rc-{user_id}-{product_id}"));

        results.push(NormalizedSubscription {
            provider,
            provider_subscription_id,
            provider_customer_id: Some(user_id.to_string()),
            product_id: Some(product_id.clone()),
            plan: BillingPlan::Pro,
            status,
            current_period_start: sub
                .purchase_date
                .or(sub.original_purchase_date)
                .or_else(|| entitlement.and_then(|ent| ent.purchase_date)),
            current_period_end: expires_at,
            cancel_at_period_end,
            discount_percent: None,
            discount_ends_at: None,
            raw_payload: Some(raw.clone()),
            event_timestamp: Some(now),
            is_terminal_revocation: sub.refunded_at.is_some(),
            is_authoritative_sync: true,
        });
    }

    results
}

fn normalize_v2_subscriptions(
    user_id: i64,
    items: Vec<RcV2SubscriptionItem>,
    configured_entitlement_id: &str,
    allow_test_store: bool,
    now: DateTime<Utc>,
    raw: Value,
) -> Vec<NormalizedSubscription> {
    let mut results = Vec::new();

    for item in items {
        if let Some(ent_list) = item.entitlements.as_ref()
            && !ent_list.items.is_empty()
            && !ent_list.items.iter().any(|ent| {
                ent.lookup_key.as_deref() == Some(configured_entitlement_id)
                    || ent.id.as_deref() == Some(configured_entitlement_id)
            })
        {
            continue;
        }

        let Some(provider) = item
            .store
            .as_deref()
            .and_then(|store| map_rc_store_to_provider_with_test_store(store, allow_test_store))
        else {
            continue;
        };

        let current_period_start = item
            .current_period_starts_at
            .or(item.starts_at)
            .and_then(ms_to_datetime);
        let current_period_end = item.current_period_ends_at.and_then(ms_to_datetime);
        let will_not_renew = item
            .auto_renewal_status
            .as_deref()
            .is_some_and(|s| s.eq_ignore_ascii_case("will_not_renew") || s.eq_ignore_ascii_case("will_pause"));

        let is_expired_by_time = current_period_end.is_some_and(|exp| exp <= now);
        let status_str = item.status.as_deref().unwrap_or("").to_ascii_lowercase();
        let gives_access = item.gives_access.unwrap_or(!is_expired_by_time);

        let status = if !gives_access
            || matches!(status_str.as_str(), "expired" | "paused" | "incomplete")
            || is_expired_by_time
        {
            SubscriptionStatus::Expired
        } else if matches!(status_str.as_str(), "in_grace_period" | "in_billing_retry") {
            SubscriptionStatus::PastDue
        } else if will_not_renew {
            SubscriptionStatus::Canceled
        } else if status_str == "trialing" {
            SubscriptionStatus::Trialing
        } else {
            SubscriptionStatus::Active
        };

        let provider_subscription_id = item
            .store_subscription_identifier
            .filter(|id| !id.trim().is_empty())
            .unwrap_or(item.id);

        results.push(NormalizedSubscription {
            provider,
            provider_subscription_id,
            provider_customer_id: Some(user_id.to_string()),
            product_id: item.product_id,
            plan: BillingPlan::Pro,
            status,
            current_period_start,
            current_period_end,
            cancel_at_period_end: will_not_renew || status == SubscriptionStatus::Expired,
            discount_percent: None,
            discount_ends_at: None,
            raw_payload: Some(raw.clone()),
            event_timestamp: Some(now),
            is_terminal_revocation: false,
            is_authoritative_sync: true,
        });
    }

    results
}

/// Maps RevenueCat store identifiers (`APP_STORE`, `MAC_APP_STORE`, `PLAY_STORE`, and lowercase
/// REST variants) to our canonical provider kind. Rejects `TEST_STORE` by default.
#[cfg(test)]
pub fn map_rc_store_to_provider(store: &str) -> Option<BillingProviderKind> {
    map_rc_store_to_provider_with_test_store(store, false)
}

/// Maps RevenueCat store identifiers to our canonical provider kind, optionally accepting
/// RevenueCat's `TEST_STORE` in non-production environments.
pub fn map_rc_store_to_provider_with_test_store(
    store: &str,
    allow_test_store: bool,
) -> Option<BillingProviderKind> {
    match store.trim().to_ascii_uppercase().as_str() {
        "APP_STORE" | "MAC_APP_STORE" => Some(BillingProviderKind::Apple),
        "PLAY_STORE" => Some(BillingProviderKind::Google),
        "TEST_STORE" if allow_test_store => Some(BillingProviderKind::Apple),
        _ => None,
    }
}

fn matches_configured_entitlement(
    single: Option<&str>,
    list: Option<&[String]>,
    configured: &str,
) -> bool {
    if let Some(ids) = list {
        if ids.is_empty() {
            return true;
        }
        return ids.iter().any(|id| id == configured);
    }
    if let Some(id) = single {
        return id == configured;
    }
    true
}

fn resolve_rc_user_id(app_user_id: Option<&str>, aliases: &[String]) -> Option<i64> {
    if let Some(id) = app_user_id.and_then(parse_positive_user_id) {
        return Some(id);
    }
    aliases
        .iter()
        .find_map(|alias| parse_positive_user_id(alias))
}

fn parse_positive_user_id(raw: &str) -> Option<i64> {
    raw.trim().parse::<i64>().ok().filter(|id| *id > 0)
}

fn collect_positive_user_ids(raw_ids: &[String]) -> Vec<i64> {
    let mut ids = Vec::new();
    for raw in raw_ids {
        if let Some(id) = parse_positive_user_id(raw)
            && !ids.contains(&id)
        {
            ids.push(id);
        }
    }
    ids
}

fn ms_to_datetime(ms: i64) -> Option<DateTime<Utc>> {
    Utc.timestamp_millis_opt(ms).single()
}

fn constant_time_str_eq(a: &str, b: &str) -> bool {
    let a_bytes = a.as_bytes();
    let b_bytes = b.as_bytes();
    a_bytes.len() == b_bytes.len() && bool::from(a_bytes.ct_eq(b_bytes))
}

fn decode_hex(input: &str) -> Option<Vec<u8>> {
    if !input.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(input.len() / 2);
    let (pairs, _) = input.as_bytes().as_chunks::<2>();
    for &[hi_byte, lo_byte] in pairs {
        let hi = hex_nibble(hi_byte)?;
        let lo = hex_nibble(lo_byte)?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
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

    fn test_rc_config(auth: Option<&str>, hmac: Option<&str>) -> RevenueCatConfig {
        RevenueCatConfig {
            api_key: Some("rc_secret_key".to_owned()),
            project_id: None,
            webhook_auth_header: auth.map(str::to_owned),
            webhook_signing_secret: hmac.map(str::to_owned),
            entitlement_id: "pro".to_owned(),
            api_base_url: "https://api.revenuecat.com".to_owned(),
            allow_test_store: false,
        }
    }

    fn sign_rc_hmac(secret: &str, ts: i64, body: &[u8]) -> String {
        let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(ts.to_string().as_bytes());
        mac.update(b".");
        mac.update(body);
        let hex: String = mac
            .finalize()
            .into_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        format!("t={ts},v1={hex}")
    }

    #[test]
    fn verifies_revenuecat_auth_header_and_optional_hmac() {
        let now = Utc::now();
        let body = br#"{"api_version":"1.0","event":{"id":"evt_1","type":"INITIAL_PURCHASE"}}"#;
        let config = test_rc_config(Some("Bearer rc_wh_token"), Some("rc_hmac_secret"));

        let mut headers = HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Bearer rc_wh_token"),
        );
        let sig = sign_rc_hmac("rc_hmac_secret", now.timestamp(), body);
        headers.insert(
            "x-revenuecat-webhook-signature",
            HeaderValue::from_str(&sig).unwrap(),
        );

        verify_revenuecat_webhook(&config, &headers, body, now)
            .expect("valid auth + HMAC should succeed");

        // Reject wrong auth token.
        let mut bad_headers = headers.clone();
        bad_headers.insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Bearer wrong_token"),
        );
        assert!(verify_revenuecat_webhook(&config, &bad_headers, body, now).is_err());

        // Reject tampered body for HMAC.
        assert!(verify_revenuecat_webhook(&config, &headers, br#"{"tampered":true}"#, now).is_err());

        // Fail closed when both auth header and signing secret are unset or blank.
        let unconfigured = test_rc_config(None, None);
        let err = verify_revenuecat_webhook(&unconfigured, &headers, body, now)
            .expect_err("must fail closed when no verification secret is configured");
        assert!(matches!(err, BillingError::ProviderUnavailable(_)));

        let blank_configured = test_rc_config(Some("   "), Some("  "));
        let err_blank = verify_revenuecat_webhook(&blank_configured, &headers, body, now)
            .expect_err("must fail closed when verification secrets are whitespace-only");
        assert!(matches!(err_blank, BillingError::ProviderUnavailable(_)));
    }

    #[test]
    fn parses_revenuecat_transfer_and_refund_cancellation_events() {
        let transfer_payload = br#"{
            "api_version": "1.0",
            "event": {
                "id": "evt_transfer_1",
                "type": "TRANSFER",
                "store": "APP_STORE",
                "event_timestamp_ms": 1795881600000,
                "transferred_from": ["$RCAnonymousID:anon1", "42", "42"],
                "transferred_to": ["99"]
            }
        }"#;
        let parsed = parse_revenuecat_webhook_event(transfer_payload, "pro", false)
            .expect("parse transfer event");
        assert_eq!(parsed.event_type, "TRANSFER");
        assert_eq!(parsed.transferred_from_user_ids, vec![42]);
        assert_eq!(parsed.transferred_to_user_ids, vec![99]);
        assert_eq!(parsed.transfer_provider, Some(BillingProviderKind::Apple));
        assert!(parsed.subscription.is_none());

        // Disallowed TEST_STORE transfer must be ignored when allow_test_store is false.
        let test_store_transfer = br#"{
            "api_version": "1.0",
            "event": {
                "id": "evt_transfer_test_store",
                "type": "TRANSFER",
                "store": "TEST_STORE",
                "transferred_from": ["42"],
                "transferred_to": ["99"]
            }
        }"#;
        let ignored = parse_revenuecat_webhook_event(test_store_transfer, "pro", false)
            .expect("parse disallowed test store transfer");
        assert!(ignored.transferred_from_user_ids.is_empty());
        assert!(ignored.transferred_to_user_ids.is_empty());

        // Customer support refund cancellation sets Expired + is_terminal_revocation = true.
        let refund_cancel = br#"{
            "api_version": "1.0",
            "event": {
                "id": "evt_refund_1",
                "type": "CANCELLATION",
                "app_user_id": "42",
                "product_id": "com.savescentral.pro.monthly",
                "entitlement_ids": ["pro"],
                "store": "APP_STORE",
                "cancel_reason": "CUSTOMER_SUPPORT",
                "event_timestamp_ms": 1795881600000,
                "original_transaction_id": "orig_txn_42"
            }
        }"#;
        let parsed_refund = parse_revenuecat_webhook_event(refund_cancel, "pro", false)
            .expect("parse refund cancellation");
        let sub = parsed_refund.subscription.expect("refund subscription");
        assert_eq!(sub.status, SubscriptionStatus::Expired);
        assert!(sub.is_terminal_revocation);
        assert!(sub.event_timestamp.is_some());
    }

    #[test]
    fn normalizes_apple_and_google_webhook_events() {
        let apple_purchase = br#"{
            "api_version": "1.0",
            "event": {
                "id": "evt_apple_1",
                "type": "INITIAL_PURCHASE",
                "app_user_id": "77",
                "product_id": "com.savescentral.pro.monthly",
                "entitlement_ids": ["pro"],
                "store": "APP_STORE",
                "period_type": "NORMAL",
                "purchased_at_ms": 1793203200000,
                "expiration_at_ms": 1795881600000,
                "original_transaction_id": "1000000999"
            }
        }"#;
        let parsed = parse_revenuecat_webhook_event(apple_purchase, "pro", false)
            .expect("parse apple purchase");
        assert_eq!(parsed.event_id, "evt_apple_1");
        assert_eq!(parsed.user_id, Some(77));
        let sub = parsed.subscription.expect("normalized subscription");
        assert_eq!(sub.provider, BillingProviderKind::Apple);
        assert_eq!(sub.provider_subscription_id, "1000000999");
        assert_eq!(sub.status, SubscriptionStatus::Active);
        assert!(!sub.cancel_at_period_end);

        let google_cancel = br#"{
            "api_version": "1.0",
            "event": {
                "id": "evt_play_1",
                "type": "CANCELLATION",
                "app_user_id": "$RCAnonymousID:abc",
                "aliases": ["88"],
                "product_id": "pro_monthly",
                "entitlement_ids": ["pro"],
                "store": "PLAY_STORE",
                "purchased_at_ms": 1793203200000,
                "expiration_at_ms": 1795881600000,
                "original_transaction_id": "GPA.1234-5678"
            }
        }"#;
        let parsed_play = parse_revenuecat_webhook_event(google_cancel, "pro", false)
            .expect("parse google cancel");
        assert_eq!(parsed_play.user_id, Some(88));
        let play_sub = parsed_play.subscription.expect("google sub");
        assert_eq!(play_sub.provider, BillingProviderKind::Google);
        assert_eq!(play_sub.status, SubscriptionStatus::Canceled);
        assert!(play_sub.cancel_at_period_end);
    }

    #[test]
    fn maps_store_names_case_insensitively() {
        assert_eq!(
            map_rc_store_to_provider("APP_STORE"),
            Some(BillingProviderKind::Apple)
        );
        assert_eq!(
            map_rc_store_to_provider("mac_app_store"),
            Some(BillingProviderKind::Apple)
        );
        assert_eq!(
            map_rc_store_to_provider("PLAY_STORE"),
            Some(BillingProviderKind::Google)
        );
        assert_eq!(map_rc_store_to_provider("STRIPE"), None);
    }

    #[tokio::test]
    async fn revenuecat_client_syncs_subscriber_state() {
        use axum::{Json, Router, extract::Path, routing::get};
        use chrono::Duration;
        use serde_json::json;

        let expires = (Utc::now() + Duration::days(20)).to_rfc3339();
        let purchased = (Utc::now() - Duration::days(10)).to_rfc3339();
        let app = Router::new().route(
            "/v1/subscribers/{app_user_id}",
            get(move |Path(uid): Path<String>| {
                let expires = expires.clone();
                let purchased = purchased.clone();
                async move {
                    assert_eq!(uid, "55");
                    Json(json!({
                        "subscriber": {
                            "entitlements": {
                                "pro": {
                                    "expires_date": expires,
                                    "product_identifier": "com.saves.pro.monthly",
                                    "purchase_date": purchased
                                }
                            },
                            "subscriptions": {
                                "com.saves.pro.monthly": {
                                    "expires_date": expires,
                                    "purchase_date": purchased,
                                    "store": "app_store",
                                    "store_transaction_id": "txn_55_01",
                                    "unsubscribe_detected_at": null,
                                    "billing_issues_detected_at": null,
                                    "refunded_at": null,
                                    "period_type": "normal"
                                }
                            }
                        }
                    }))
                }
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = RevenueCatClient::new(RevenueCatConfig {
            api_key: Some("rc_sk_test".to_owned()),
            project_id: None,
            webhook_auth_header: None,
            webhook_signing_secret: None,
            entitlement_id: "pro".to_owned(),
            api_base_url: format!("http://{addr}"),
            allow_test_store: false,
        })
        .unwrap();

        let sync = client.sync_customer_subscriptions(55).await.unwrap();
        assert_eq!(sync.subscriptions.len(), 1);
        assert_eq!(sync.subscriptions[0].provider, BillingProviderKind::Apple);
        assert_eq!(sync.subscriptions[0].provider_subscription_id, "txn_55_01");
        assert_eq!(sync.subscriptions[0].status, SubscriptionStatus::Active);
        assert!(!sync.subscriptions[0].cancel_at_period_end);

        server.abort();
    }

    #[tokio::test]
    async fn revenuecat_client_syncs_v2_customer_subscriptions_with_test_store() {
        use axum::{Json, Router, extract::Path, routing::get};
        use chrono::Duration;
        use serde_json::json;

        assert_eq!(map_rc_store_to_provider("TEST_STORE"), None);
        assert_eq!(
            map_rc_store_to_provider_with_test_store("TEST_STORE", true),
            Some(BillingProviderKind::Apple)
        );

        let now = Utc::now();
        let starts_ms = (now - Duration::days(1)).timestamp_millis();
        let ends_ms = (now + Duration::days(29)).timestamp_millis();

        let app = Router::new().route(
            "/v2/projects/{project_id}/customers/{customer_id}/subscriptions",
            get(move |Path((project_id, customer_id)): Path<(String, String)>| async move {
                assert_eq!(project_id, "proj1722365e");
                assert_eq!(customer_id, "77");
                Json(json!({
                    "object": "list",
                    "items": [
                        {
                            "id": "sub_v2_test_01",
                            "product_id": "prodc1afb2599d",
                            "store": "test_store",
                            "store_subscription_identifier": "rc_test_txn_77",
                            "status": "active",
                            "gives_access": true,
                            "auto_renewal_status": "will_renew",
                            "starts_at": starts_ms,
                            "current_period_starts_at": starts_ms,
                            "current_period_ends_at": ends_ms,
                            "entitlements": {
                                "items": [
                                    { "id": "entl195dae488b", "lookup_key": "saves_central_pro" }
                                ]
                            }
                        }
                    ]
                }))
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = RevenueCatClient::new(RevenueCatConfig {
            api_key: Some("sk_v2_test".to_owned()),
            project_id: Some("proj1722365e".to_owned()),
            webhook_auth_header: None,
            webhook_signing_secret: None,
            entitlement_id: "saves_central_pro".to_owned(),
            api_base_url: format!("http://{addr}"),
            allow_test_store: true,
        })
        .unwrap();

        let sync = client.sync_customer_subscriptions(77).await.unwrap();
        assert_eq!(sync.subscriptions.len(), 1);
        assert_eq!(sync.subscriptions[0].provider, BillingProviderKind::Apple);
        assert_eq!(sync.subscriptions[0].provider_subscription_id, "rc_test_txn_77");
        assert_eq!(sync.subscriptions[0].status, SubscriptionStatus::Active);
        assert!(!sync.subscriptions[0].cancel_at_period_end);

        server.abort();
    }
}
