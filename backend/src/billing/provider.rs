//! Unified provider boundary for subscription checkout, customer portal, sync, and cancellation.
//!
//! Concrete billing providers (`polar`, `revenuecat`) implement these traits so business logic
//! in [`crate::billing::BillingService`] remains decoupled from vendor HTTP schemas.

use super::{BillingError, BillingPlan, BillingProviderKind, SubscriptionStatus};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use std::future::Future;

/// Parameters passed to a web billing provider when creating a hosted checkout session.
#[derive(Debug, Clone)]
pub struct CheckoutInput {
    pub user_id: i64,
    pub email: String,
    pub name: Option<String>,
    pub success_url: String,
    pub return_url: String,
    pub discount_id: Option<String>,
}

/// Hosted checkout session returned by `POST /api/v1/billing/checkout`.
#[derive(Debug, Clone, Serialize)]
pub struct CheckoutSessionResult {
    pub checkout_id: String,
    pub checkout_url: String,
    pub provider: BillingProviderKind,
}

/// Parameters passed to a billing provider when generating a pre-authenticated customer portal URL.
#[derive(Debug, Clone)]
pub struct PortalInput {
    pub user_id: i64,
    pub provider_customer_id: Option<String>,
    pub return_url: String,
}

/// Customer portal URL returned by `POST /api/v1/billing/portal`.
#[derive(Debug, Clone, Serialize)]
pub struct PortalSessionResult {
    pub portal_url: String,
    pub provider: BillingProviderKind,
}

/// Provider-agnostic subscription snapshot normalized from webhooks or REST reconciliation.
#[derive(Debug, Clone)]
pub struct NormalizedSubscription {
    pub provider: BillingProviderKind,
    pub provider_subscription_id: String,
    pub provider_customer_id: Option<String>,
    pub product_id: Option<String>,
    pub plan: BillingPlan,
    pub status: SubscriptionStatus,
    pub current_period_start: Option<DateTime<Utc>>,
    pub current_period_end: Option<DateTime<Utc>>,
    pub cancel_at_period_end: bool,
    pub discount_percent: Option<i32>,
    pub discount_ends_at: Option<DateTime<Utc>>,
    pub raw_payload: Option<Value>,
    /// Provider-reported event or modification timestamp used to reject out-of-order deliveries.
    pub event_timestamp: Option<DateTime<Utc>>,
    /// True when the event represents an irreversible terminal revocation (e.g., Polar
    /// `subscription.revoked` or a RevenueCat customer-support refund revocation).
    pub is_terminal_revocation: bool,
    /// True when the snapshot originates from a direct authoritative REST API sync.
    pub is_authoritative_sync: bool,
}

/// Canonical state returned by a provider sync request for a single user.
#[derive(Debug, Clone, Default)]
pub struct ProviderSyncOutcome {
    pub provider_customer_id: Option<String>,
    pub subscriptions: Vec<NormalizedSubscription>,
}

/// Web checkout, customer portal, and subscription revocation capability (implemented by Polar).
pub trait BillingCheckoutProvider {
    fn create_checkout(
        &self,
        input: &CheckoutInput,
    ) -> impl Future<Output = Result<CheckoutSessionResult, BillingError>> + Send;

    fn create_portal_session(
        &self,
        input: &PortalInput,
    ) -> impl Future<Output = Result<PortalSessionResult, BillingError>> + Send;

    fn revoke_subscription(
        &self,
        provider_subscription_id: &str,
    ) -> impl Future<Output = Result<(), BillingError>> + Send;
}

/// Server-to-server subscription state reconciliation capability (implemented by Polar & RevenueCat).
pub trait BillingSyncProvider {
    fn sync_customer_subscriptions(
        &self,
        user_id: i64,
    ) -> impl Future<Output = Result<ProviderSyncOutcome, BillingError>> + Send;
}
