//! Multi-provider subscription billing, entitlement evaluation, and monthly quota enforcement.
//!
//! Coordinates Polar (web Merchant of Record), RevenueCat (iOS App Store & Google Play IAP),
//! and complimentary `early_adopter` grants behind a single domain service.

pub mod polar;
pub mod provider;
pub mod revenuecat;

use self::{
    polar::{PolarClient, parse_polar_webhook_event, verify_polar_webhook_signature},
    provider::{
        BillingCheckoutProvider, BillingSyncProvider, CheckoutInput, CheckoutSessionResult,
        NormalizedSubscription, PortalInput, PortalSessionResult,
    },
    revenuecat::{
        RevenueCatClient, parse_revenuecat_webhook_event, verify_revenuecat_webhook,
    },
};
use crate::config::{
    BillingConfig, DEFAULT_BILLING_CURRENCY, DEFAULT_PRO_PRICE_MONTHLY_CENTS,
};
use axum::http::HeaderMap;
use chrono::{DateTime, Datelike, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::fmt;
use url::Url;
use uuid::Uuid;

/// Monthly usage metric key stored in `billing_usage_monthly.metric`.
pub const METRIC_AI_SEARCH: &str = "ai_search";

/// Subscription plan tier.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BillingPlan {
    Free,
    Pro,
}

impl BillingPlan {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Free => "free",
            Self::Pro => "pro",
        }
    }

    pub fn from_db(raw: &str) -> Self {
        match raw {
            "pro" => Self::Pro,
            _ => Self::Free,
        }
    }
}

/// Billing provider / grant origin stored in `billing_subscriptions.provider`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BillingProviderKind {
    Polar,
    Apple,
    Google,
    EarlyAdopter,
}

impl BillingProviderKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Polar => "polar",
            Self::Apple => "apple",
            Self::Google => "google",
            Self::EarlyAdopter => "early_adopter",
        }
    }

    pub fn from_db(raw: &str) -> Self {
        match raw {
            "polar" => Self::Polar,
            "apple" => Self::Apple,
            "google" => Self::Google,
            _ => Self::EarlyAdopter,
        }
    }

    /// Returns `true` for paid billing providers (`polar`, `apple`, `google`), excluding
    /// complimentary `early_adopter` grants.
    pub fn is_paid_provider(self) -> bool {
        matches!(self, Self::Polar | Self::Apple | Self::Google)
    }

    /// Returns `true` when the subscription is managed outside the web portal (iOS/Android stores).
    pub fn is_managed_externally(self) -> bool {
        matches!(self, Self::Apple | Self::Google)
    }

    pub fn management_platform(self) -> ManagementPlatform {
        match self {
            Self::Polar => ManagementPlatform::Web,
            Self::Apple => ManagementPlatform::Ios,
            Self::Google => ManagementPlatform::Android,
            Self::EarlyAdopter => ManagementPlatform::EarlyAdopter,
        }
    }
}

/// Platform where the user manages or cancels their subscription.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ManagementPlatform {
    Web,
    Ios,
    Android,
    EarlyAdopter,
}

impl ManagementPlatform {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Ios => "ios",
            Self::Android => "android",
            Self::EarlyAdopter => "early_adopter",
        }
    }
}

/// Normalized lifecycle state of a subscription row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubscriptionStatus {
    Active,
    Trialing,
    PastDue,
    Canceled,
    Expired,
}

impl SubscriptionStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Trialing => "trialing",
            Self::PastDue => "past_due",
            Self::Canceled => "canceled",
            Self::Expired => "expired",
        }
    }

    pub fn from_db(raw: &str) -> Self {
        match raw {
            "active" => Self::Active,
            "trialing" => Self::Trialing,
            "past_due" => Self::PastDue,
            "canceled" => Self::Canceled,
            _ => Self::Expired,
        }
    }
}

/// Public subscription summary returned inside `GET /api/v1/billing/status`.
#[derive(Debug, Clone, Serialize)]
pub struct SubscriptionSummary {
    pub id: Uuid,
    pub provider: BillingProviderKind,
    pub status: SubscriptionStatus,
    pub current_period_start: Option<DateTime<Utc>>,
    pub current_period_end: Option<DateTime<Utc>>,
    pub cancel_at_period_end: bool,
    pub discount_percent: Option<i32>,
    pub discount_ends_at: Option<DateTime<Utc>>,
    pub managed_externally: bool,
    pub management_platform: ManagementPlatform,
}

/// Resolved feature limits and live usage counters for the signed-in user.
#[derive(Debug, Clone, Serialize)]
pub struct BillingEntitlements {
    pub ai_search_limit: i32,
    pub ai_search_used: i32,
    pub ai_search_remaining: i32,
    pub ai_search_resets_at: DateTime<Utc>,
    pub manual_collections_limit: Option<i32>,
    pub manual_collections_used: i64,
    pub mobile_share_enabled: bool,
    pub mcp_enabled: bool,
    pub x_oauth_enabled: bool,
}

/// Feature flags indicating which billing providers are enabled in this deployment.
#[derive(Debug, Clone, Serialize)]
pub struct BillingProviderAvailability {
    pub web_checkout_enabled: bool,
    pub web_portal_enabled: bool,
    pub mobile_iap_enabled: bool,
}

/// Response payload for `GET /api/v1/billing/status` and `POST /api/v1/billing/sync`.
#[derive(Debug, Clone, Serialize)]
pub struct BillingStatusResponse {
    pub plan: BillingPlan,
    pub is_pro: bool,
    pub price_monthly_cents: i32,
    pub currency: String,
    pub subscription: Option<SubscriptionSummary>,
    pub entitlements: BillingEntitlements,
    pub providers: BillingProviderAvailability,
}

/// Atomic reservation returned by [`BillingService::reserve_ai_search_quota`].
///
/// Pass back to [`BillingService::release_ai_search_quota`] if the upstream Gemini call fails
/// so transient outages do not consume the user's monthly quota.
#[derive(Debug, Clone)]
pub struct AiSearchQuotaReservation {
    pub user_id: i64,
    pub period_ym: String,
    pub used: i32,
    pub limit: i32,
    pub remaining: i32,
}

/// Optional provider target for `POST /api/v1/billing/sync`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncProviderTarget {
    Polar,
    Revenuecat,
}

/// Domain errors returned by billing, entitlement, and webhook operations.
#[derive(Debug)]
pub enum BillingError {
    BadRequest(String),
    ProRequired {
        feature: &'static str,
        message: String,
    },
    AiSearchLimitReached {
        is_pro: bool,
        limit: i32,
        resets_at: DateTime<Utc>,
    },
    ManualCollectionLimitReached {
        limit: i32,
    },
    ManagedOnOtherPlatform {
        platform: ManagementPlatform,
    },
    AlreadySubscribed,
    ProviderUnavailable(String),
    InvalidWebhookSignature(String),
    ProviderNetwork {
        provider: &'static str,
        detail: String,
    },
    ProviderUpstream {
        provider: &'static str,
        status: u16,
        detail: String,
    },
    Database(sqlx::Error),
}

impl fmt::Display for BillingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadRequest(msg) => f.write_str(msg),
            Self::ProRequired { message, .. } => f.write_str(message),
            Self::AiSearchLimitReached {
                is_pro,
                limit,
                resets_at,
            } => {
                if *is_pro {
                    write!(
                        f,
                        "You have reached your monthly fair-use limit of {limit} AI searches. Your quota resets on {}.",
                        resets_at.format("%B %-d, %Y")
                    )
                } else {
                    write!(
                        f,
                        "You have used all {limit} free AI searches for this month. Upgrade to Pro for up to 200 AI searches/month."
                    )
                }
            }
            Self::ManualCollectionLimitReached { limit } => write!(
                f,
                "Free accounts can create up to {limit} manual collections. Upgrade to Pro for unlimited manual collections."
            ),
            Self::ManagedOnOtherPlatform { platform } => {
                let store = match platform {
                    ManagementPlatform::Ios => "the Apple App Store",
                    ManagementPlatform::Android => "Google Play",
                    ManagementPlatform::Web => "the web",
                    ManagementPlatform::EarlyAdopter => "Saves Central",
                };
                write!(
                    f,
                    "Your Pro subscription is already managed on {store}. Manage or cancel it there to avoid double billing."
                )
            }
            Self::AlreadySubscribed => {
                f.write_str("You already have an active Pro subscription on the web.")
            }
            Self::ProviderUnavailable(msg) => f.write_str(msg),
            Self::InvalidWebhookSignature(msg) => f.write_str(msg),
            Self::ProviderNetwork { provider, detail } => {
                write!(f, "{provider} network error: {detail}")
            }
            Self::ProviderUpstream {
                provider,
                status,
                detail,
            } => write!(f, "{provider} upstream error (HTTP {status}): {detail}"),
            Self::Database(err) => write!(f, "database error: {err}"),
        }
    }
}

impl std::error::Error for BillingError {}

impl From<sqlx::Error> for BillingError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

/// Internal database row representation of `billing_subscriptions`.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct SubscriptionRow {
    pub id: Uuid,
    pub provider: String,
    pub provider_subscription_id: String,
    pub plan: String,
    pub status: String,
    pub current_period_start: Option<DateTime<Utc>>,
    pub current_period_end: Option<DateTime<Utc>>,
    pub cancel_at_period_end: bool,
    pub discount_percent: Option<i32>,
    pub discount_ends_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

impl SubscriptionRow {
    fn provider_kind(&self) -> BillingProviderKind {
        BillingProviderKind::from_db(&self.provider)
    }

    fn plan_kind(&self) -> BillingPlan {
        BillingPlan::from_db(&self.plan)
    }

    fn status_kind(&self) -> SubscriptionStatus {
        SubscriptionStatus::from_db(&self.status)
    }

    /// Returns `true` if this row currently grants Pro entitlements at timestamp `now`.
    pub fn grants_pro_at(&self, now: DateTime<Utc>) -> bool {
        if self.plan_kind() != BillingPlan::Pro {
            return false;
        }
        match self.status_kind() {
            SubscriptionStatus::Active | SubscriptionStatus::Trialing => {
                self.current_period_end.is_none_or(|end| end > now)
            }
            // Past-due and canceled subscriptions retain access until the paid period ends.
            SubscriptionStatus::PastDue | SubscriptionStatus::Canceled => {
                self.current_period_end.is_some_and(|end| end > now)
            }
            SubscriptionStatus::Expired => false,
        }
    }

    fn to_summary(&self) -> SubscriptionSummary {
        let provider = self.provider_kind();
        SubscriptionSummary {
            id: self.id,
            provider,
            status: self.status_kind(),
            current_period_start: self.current_period_start,
            current_period_end: self.current_period_end,
            cancel_at_period_end: self.cancel_at_period_end,
            discount_percent: self.discount_percent,
            discount_ends_at: self.discount_ends_at,
            managed_externally: provider.is_managed_externally(),
            management_platform: provider.management_platform(),
        }
    }
}

/// Unified billing domain service held in `AppState`.
#[derive(Clone)]
pub struct BillingService {
    config: BillingConfig,
    polar: Option<PolarClient>,
    revenuecat: Option<RevenueCatClient>,
}

impl BillingService {
    /// Initializes configured provider clients from [`BillingConfig`].
    pub fn new(config: BillingConfig) -> Result<Self, reqwest::Error> {
        let polar = match config.polar.clone() {
            Some(polar_cfg) => Some(PolarClient::new(polar_cfg)?),
            None => None,
        };
        let revenuecat = match config.revenuecat.clone() {
            Some(rc_cfg) => Some(RevenueCatClient::new(rc_cfg)?),
            None => None,
        };
        Ok(Self {
            config,
            polar,
            revenuecat,
        })
    }

    /// Constructs a local/test instance with no external providers enabled and default limits.
    #[cfg(test)]
    pub fn disabled_for_test() -> Self {
        Self::new(BillingConfig::default()).expect("default billing service")
    }

    pub fn provider_availability(&self) -> BillingProviderAvailability {
        BillingProviderAvailability {
            web_checkout_enabled: self.polar.is_some(),
            web_portal_enabled: self.polar.is_some(),
            mobile_iap_enabled: self.revenuecat.is_some(),
        }
    }

    /// Resolves the user's current plan, active subscription summary, monthly quotas, and provider flags.
    pub async fn get_status(
        &self,
        pool: &PgPool,
        user_id: i64,
    ) -> Result<BillingStatusResponse, BillingError> {
        let now = Utc::now();
        let rows = list_user_subscriptions(pool, user_id).await?;
        let (is_pro, effective_sub) = select_effective_subscription(&rows, now);
        let plan = if is_pro {
            BillingPlan::Pro
        } else {
            BillingPlan::Free
        };

        let period_ym = utc_period_ym(now);
        let ai_search_used = get_monthly_usage(pool, user_id, &period_ym, METRIC_AI_SEARCH).await?;
        let ai_search_limit = self.ai_search_limit_for(is_pro);
        let ai_search_remaining = (ai_search_limit - ai_search_used).max(0);
        let ai_search_resets_at = next_utc_month_start(now);

        let manual_collections_used = count_manual_collections(pool, user_id).await?;
        let manual_collections_limit = if is_pro {
            None
        } else {
            Some(self.config.free_manual_collection_limit)
        };

        Ok(BillingStatusResponse {
            plan,
            is_pro,
            price_monthly_cents: DEFAULT_PRO_PRICE_MONTHLY_CENTS,
            currency: DEFAULT_BILLING_CURRENCY.to_owned(),
            subscription: effective_sub.map(|row| row.to_summary()),
            entitlements: BillingEntitlements {
                ai_search_limit,
                ai_search_used,
                ai_search_remaining,
                ai_search_resets_at,
                manual_collections_limit,
                manual_collections_used,
                mobile_share_enabled: is_pro,
                mcp_enabled: is_pro,
                x_oauth_enabled: true,
            },
            providers: self.provider_availability(),
        })
    }

    /// Returns `Ok(())` when the user has an active Pro entitlement, otherwise `402 Payment Required`
    /// with `code: "pro_required"` and the gated `feature` key.
    pub async fn require_pro_entitlement(
        &self,
        pool: &PgPool,
        user_id: i64,
        feature: &'static str,
    ) -> Result<(), BillingError> {
        if self.is_user_pro(pool, user_id).await? {
            return Ok(());
        }
        let message = match feature {
            "mobile_share" => {
                "Saving posts from the mobile share sheet requires Saves Central Pro.".to_owned()
            }
            "mcp" => "MCP server access requires Saves Central Pro.".to_owned(),
            _ => "This feature requires Saves Central Pro.".to_owned(),
        };
        Err(BillingError::ProRequired { feature, message })
    }

    /// Enforces the Free account manual-collection cap (`source = 'manual'`).
    ///
    /// Imported and synced collections (`source != 'manual'`) are never capped.
    pub async fn check_manual_collection_limit(
        &self,
        pool: &PgPool,
        user_id: i64,
    ) -> Result<(), BillingError> {
        if self.is_user_pro(pool, user_id).await? {
            return Ok(());
        }
        let used = count_manual_collections(pool, user_id).await?;
        let limit = self.config.free_manual_collection_limit;
        if used >= i64::from(limit) {
            return Err(BillingError::ManualCollectionLimitReached { limit });
        }
        Ok(())
    }

    /// Atomically reserves one monthly AI search unit in PostgreSQL before calling Gemini.
    ///
    /// Uses a guarded `INSERT ... ON CONFLICT DO UPDATE ... WHERE used_count < $limit` statement
    /// so concurrent requests cannot race past the monthly cap.
    pub async fn reserve_ai_search_quota(
        &self,
        pool: &PgPool,
        user_id: i64,
    ) -> Result<AiSearchQuotaReservation, BillingError> {
        let now = Utc::now();
        let is_pro = self.is_user_pro(pool, user_id).await?;
        let limit = self.ai_search_limit_for(is_pro);
        let period_ym = utc_period_ym(now);
        let resets_at = next_utc_month_start(now);

        let used: Option<i32> = sqlx::query_scalar(
            r#"
            INSERT INTO billing_usage_monthly (user_id, period_ym, metric, used_count, updated_at)
            VALUES ($1, $2, $3, 1, NOW())
            ON CONFLICT (user_id, period_ym, metric) DO UPDATE
            SET used_count = billing_usage_monthly.used_count + 1,
                updated_at = NOW()
            WHERE billing_usage_monthly.used_count < $4
            RETURNING used_count
            "#,
        )
        .bind(user_id)
        .bind(&period_ym)
        .bind(METRIC_AI_SEARCH)
        .bind(limit)
        .fetch_optional(pool)
        .await?;

        match used {
            Some(used) => Ok(AiSearchQuotaReservation {
                user_id,
                period_ym,
                used,
                limit,
                remaining: (limit - used).max(0),
            }),
            None => Err(BillingError::AiSearchLimitReached {
                is_pro,
                limit,
                resets_at,
            }),
        }
    }

    /// Rolls back a previously reserved AI search unit when the upstream Gemini request fails.
    pub async fn release_ai_search_quota(
        &self,
        pool: &PgPool,
        reservation: &AiSearchQuotaReservation,
    ) {
        let result = sqlx::query(
            r#"
            UPDATE billing_usage_monthly
            SET used_count = GREATEST(used_count - 1, 0),
                updated_at = NOW()
            WHERE user_id = $1 AND period_ym = $2 AND metric = $3
            "#,
        )
        .bind(reservation.user_id)
        .bind(&reservation.period_ym)
        .bind(METRIC_AI_SEARCH)
        .execute(pool)
        .await;

        if let Err(error) = result {
            tracing::warn!(
                user_id = reservation.user_id,
                period_ym = %reservation.period_ym,
                error = %error,
                "Failed to roll back AI search quota after upstream Gemini error"
            );
        }
    }

    /// Starts a Polar web checkout session, enforcing redirect-origin validation and the
    /// cross-platform double-billing guard.
    ///
    /// Users on a complimentary `early_adopter` grant are allowed to initiate checkout early;
    /// if `POLAR_EARLY_ADOPTER_DISCOUNT_ID` is configured, it is automatically applied.
    pub async fn create_checkout(
        &self,
        pool: &PgPool,
        frontend_url: &str,
        user_id: i64,
        email: &str,
        name: Option<&str>,
        success_url: Option<&str>,
        return_url: Option<&str>,
    ) -> Result<CheckoutSessionResult, BillingError> {
        let polar = self.polar.as_ref().ok_or_else(|| {
            BillingError::ProviderUnavailable(
                "Web checkout is not configured on this server.".to_owned(),
            )
        })?;

        let now = Utc::now();
        let rows = list_user_subscriptions(pool, user_id).await?;

        // Cross-platform double-billing guard: only active PAID subscriptions block checkout.
        if let Some(active_paid) = find_active_paid_subscription(&rows, now) {
            return match active_paid.provider_kind() {
                BillingProviderKind::Polar => Err(BillingError::AlreadySubscribed),
                BillingProviderKind::Apple => Err(BillingError::ManagedOnOtherPlatform {
                    platform: ManagementPlatform::Ios,
                }),
                BillingProviderKind::Google => Err(BillingError::ManagedOnOtherPlatform {
                    platform: ManagementPlatform::Android,
                }),
                BillingProviderKind::EarlyAdopter => unreachable!("early_adopter is not paid"),
            };
        }

        let validated_success_url = match success_url {
            Some(raw) => validate_frontend_redirect_url(raw, frontend_url, "success_url")?,
            None => format!("{frontend_url}/settings?billing=success&checkout_id={{CHECKOUT_ID}}"),
        };
        let validated_return_url = match return_url {
            Some(raw) => validate_frontend_redirect_url(raw, frontend_url, "return_url")?,
            None => format!("{frontend_url}/settings"),
        };

        let has_early_adopter_grant = rows
            .iter()
            .any(|row| row.provider_kind() == BillingProviderKind::EarlyAdopter);
        let discount_id = if has_early_adopter_grant {
            polar.config().early_adopter_discount_id.clone()
        } else {
            None
        };

        polar
            .create_checkout(&CheckoutInput {
                user_id,
                email: email.to_owned(),
                name: name.map(str::to_owned),
                success_url: validated_success_url,
                return_url: validated_return_url,
                discount_id,
            })
            .await
    }

    /// Generates a pre-authenticated Polar Customer Portal URL for managing web billing.
    pub async fn create_portal(
        &self,
        pool: &PgPool,
        frontend_url: &str,
        user_id: i64,
    ) -> Result<PortalSessionResult, BillingError> {
        let polar = self.polar.as_ref().ok_or_else(|| {
            BillingError::ProviderUnavailable(
                "Web billing portal is not configured on this server.".to_owned(),
            )
        })?;

        let provider_customer_id = get_billing_customer_id(pool, user_id, "polar").await?;

        // If the user has an active mobile subscription and no Polar customer record, guide them
        // to the native store instead of failing with a cryptic Polar 404.
        if provider_customer_id.is_none() {
            let rows = list_user_subscriptions(pool, user_id).await?;
            if let Some(active_paid) = find_active_paid_subscription(&rows, Utc::now())
                && active_paid.provider_kind().is_managed_externally()
            {
                return Err(BillingError::ManagedOnOtherPlatform {
                    platform: active_paid.provider_kind().management_platform(),
                });
            }
        }

        polar
            .create_portal_session(&PortalInput {
                user_id,
                provider_customer_id,
                return_url: format!("{frontend_url}/settings"),
            })
            .await
    }

    /// Reconciles subscription state directly with configured provider REST API(s) and returns
    /// the refreshed [`BillingStatusResponse`].
    pub async fn sync_subscriptions(
        &self,
        pool: &PgPool,
        user_id: i64,
        target: Option<SyncProviderTarget>,
    ) -> Result<BillingStatusResponse, BillingError> {
        let sync_polar = matches!(target, None | Some(SyncProviderTarget::Polar));
        let sync_rc = matches!(target, None | Some(SyncProviderTarget::Revenuecat));

        if sync_polar && let Some(polar) = self.polar.as_ref() {
            let outcome = polar.sync_customer_subscriptions(user_id).await?;
            if let Some(customer_id) = outcome.provider_customer_id.as_deref() {
                upsert_billing_customer(pool, user_id, "polar", customer_id).await?;
            }
            let active_ids: Vec<String> = outcome
                .subscriptions
                .iter()
                .map(|sub| sub.provider_subscription_id.clone())
                .collect();
            for sub in &outcome.subscriptions {
                upsert_subscription(pool, user_id, sub).await?;
            }
            expire_absent_provider_subscriptions(pool, user_id, &["polar"], &active_ids).await?;
        } else if target == Some(SyncProviderTarget::Polar) {
            return Err(BillingError::ProviderUnavailable(
                "Polar billing sync is not configured on this server.".to_owned(),
            ));
        }

        if sync_rc && let Some(rc) = self.revenuecat.as_ref() {
            if rc.can_sync_via_api() {
                let outcome = rc.sync_customer_subscriptions(user_id).await?;
                if let Some(customer_id) = outcome.provider_customer_id.as_deref() {
                    upsert_billing_customer(pool, user_id, "revenuecat", customer_id).await?;
                }
                let active_ids: Vec<String> = outcome
                    .subscriptions
                    .iter()
                    .map(|sub| sub.provider_subscription_id.clone())
                    .collect();
                for sub in &outcome.subscriptions {
                    upsert_subscription(pool, user_id, sub).await?;
                }
                expire_absent_provider_subscriptions(
                    pool,
                    user_id,
                    &["apple", "google"],
                    &active_ids,
                )
                .await?;
            } else if target == Some(SyncProviderTarget::Revenuecat) {
                return Err(BillingError::ProviderUnavailable(
                    "RevenueCat API sync key is not configured on this server.".to_owned(),
                ));
            }
        } else if target == Some(SyncProviderTarget::Revenuecat) {
            return Err(BillingError::ProviderUnavailable(
                "RevenueCat billing sync is not configured on this server.".to_owned(),
            ));
        }

        self.get_status(pool, user_id).await
    }

    /// Verifies, deduplicates, and processes a Polar webhook delivery.
    pub async fn handle_polar_webhook(
        &self,
        pool: &PgPool,
        headers: &HeaderMap,
        raw_body: &[u8],
    ) -> Result<(), BillingError> {
        let secret = self.config.polar_webhook_secret.as_deref().ok_or_else(|| {
            BillingError::ProviderUnavailable(
                "Polar webhook secret is not configured on this server.".to_owned(),
            )
        })?;

        let verified = verify_polar_webhook_signature(secret, headers, raw_body, Utc::now())?;
        let parsed = parse_polar_webhook_event(raw_body)?;

        let is_new =
            record_webhook_event(pool, "polar", &verified.webhook_id, &parsed.event_type).await?;
        if !is_new {
            tracing::debug!(
                webhook_id = %verified.webhook_id,
                event_type = %parsed.event_type,
                "Ignoring duplicate Polar webhook event"
            );
            return Ok(());
        }

        let user_id = match parsed.user_id {
            Some(id) => Some(id),
            None => match parsed.provider_customer_id.as_deref() {
                Some(cust_id) => find_user_id_by_billing_customer(pool, "polar", cust_id).await?,
                None => None,
            },
        };

        let Some(user_id) = user_id else {
            tracing::warn!(
                webhook_id = %verified.webhook_id,
                event_type = %parsed.event_type,
                provider_customer_id = ?parsed.provider_customer_id,
                "Polar webhook could not be matched to a local user"
            );
            return Ok(());
        };

        if !user_exists(pool, user_id).await? {
            tracing::warn!(
                user_id,
                webhook_id = %verified.webhook_id,
                "Polar webhook referenced non-existent user; skipping"
            );
            return Ok(());
        }

        if let Some(customer_id) = parsed.provider_customer_id.as_deref() {
            upsert_billing_customer(pool, user_id, "polar", customer_id).await?;
        }

        for sub in &parsed.subscriptions {
            upsert_subscription(pool, user_id, sub).await?;
        }

        if parsed.is_customer_state_snapshot {
            let active_ids: Vec<String> = parsed
                .subscriptions
                .iter()
                .map(|sub| sub.provider_subscription_id.clone())
                .collect();
            expire_absent_provider_subscriptions(pool, user_id, &["polar"], &active_ids).await?;
        }

        tracing::info!(
            user_id,
            webhook_id = %verified.webhook_id,
            event_type = %parsed.event_type,
            subscription_count = parsed.subscriptions.len(),
            "Processed Polar webhook event"
        );
        Ok(())
    }

    /// Verifies, deduplicates, and processes a RevenueCat webhook delivery.
    pub async fn handle_revenuecat_webhook(
        &self,
        pool: &PgPool,
        headers: &HeaderMap,
        raw_body: &[u8],
    ) -> Result<(), BillingError> {
        let rc_config = self.config.revenuecat.as_ref().ok_or_else(|| {
            BillingError::ProviderUnavailable(
                "RevenueCat webhook verification is not configured on this server.".to_owned(),
            )
        })?;

        verify_revenuecat_webhook(rc_config, headers, raw_body, Utc::now())?;
        let parsed = parse_revenuecat_webhook_event(
            raw_body,
            &rc_config.entitlement_id,
            rc_config.allow_test_store,
        )?;

        let is_new =
            record_webhook_event(pool, "revenuecat", &parsed.event_id, &parsed.event_type).await?;
        if !is_new {
            tracing::debug!(
                event_id = %parsed.event_id,
                event_type = %parsed.event_type,
                "Ignoring duplicate RevenueCat webhook event"
            );
            return Ok(());
        }

        let Some(user_id) = parsed.user_id else {
            tracing::warn!(
                event_id = %parsed.event_id,
                event_type = %parsed.event_type,
                "RevenueCat webhook did not include a numeric user ID; skipping"
            );
            return Ok(());
        };

        if !user_exists(pool, user_id).await? {
            tracing::warn!(
                user_id,
                event_id = %parsed.event_id,
                "RevenueCat webhook referenced non-existent user; skipping"
            );
            return Ok(());
        }

        if let Some(sub) = parsed.subscription.as_ref() {
            if let Some(cust_id) = sub.provider_customer_id.as_deref() {
                upsert_billing_customer(pool, user_id, "revenuecat", cust_id).await?;
            }
            upsert_subscription(pool, user_id, sub).await?;
        } else if matches!(
            parsed.event_type.as_str(),
            "TRANSFER" | "SUBSCRIBER_ALIAS"
        ) && let Some(rc) = self.revenuecat.as_ref()
            && rc.can_sync_via_api()
        {
            // Follow RevenueCat's hybrid sync pattern for transfer/alias events.
            let _ = self
                .sync_subscriptions(pool, user_id, Some(SyncProviderTarget::Revenuecat))
                .await;
        }

        tracing::info!(
            user_id,
            event_id = %parsed.event_id,
            event_type = %parsed.event_type,
            "Processed RevenueCat webhook event"
        );
        Ok(())
    }

    /// Cancels/revokes any active Polar subscription before permanently deleting a user account.
    ///
    /// Returns an error if Polar is configured and cancellation fails so the account is never
    /// deleted while rebilling remains active.
    pub async fn cancel_active_polar_subscriptions_for_deletion(
        &self,
        pool: &PgPool,
        user_id: i64,
    ) -> Result<(), BillingError> {
        let rows = list_user_subscriptions(pool, user_id).await?;
        let active_polar: Vec<&SubscriptionRow> = rows
            .iter()
            .filter(|row| {
                row.provider_kind() == BillingProviderKind::Polar
                    && matches!(
                        row.status_kind(),
                        SubscriptionStatus::Active
                            | SubscriptionStatus::Trialing
                            | SubscriptionStatus::PastDue
                    )
            })
            .collect();

        if active_polar.is_empty() {
            return Ok(());
        }

        let Some(polar) = self.polar.as_ref() else {
            tracing::warn!(
                user_id,
                subscription_count = active_polar.len(),
                "User has active Polar subscription(s) during account deletion, but Polar API credentials are not configured"
            );
            return Ok(());
        };

        for row in active_polar {
            polar
                .revoke_subscription(&row.provider_subscription_id)
                .await
                .map_err(|error| {
                    tracing::error!(
                        user_id,
                        polar_subscription_id = %row.provider_subscription_id,
                        error = %error,
                        "Failed to cancel active Polar subscription before account deletion"
                    );
                    BillingError::ProviderUpstream {
                        provider: "polar",
                        status: 502,
                        detail: "Could not cancel your active web subscription with our billing provider. Your account was not deleted so you won't continue to be billed—please try again or cancel from Billing settings first.".to_owned(),
                    }
                })?;

            sqlx::query(
                r#"
                UPDATE billing_subscriptions
                SET status = 'expired',
                    cancel_at_period_end = TRUE,
                    current_period_end = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                "#,
            )
            .bind(row.id)
            .execute(pool)
            .await?;

            tracing::info!(
                user_id,
                polar_subscription_id = %row.provider_subscription_id,
                "Revoked active Polar subscription prior to account deletion"
            );
        }

        Ok(())
    }

    async fn is_user_pro(&self, pool: &PgPool, user_id: i64) -> Result<bool, BillingError> {
        let rows = list_user_subscriptions(pool, user_id).await?;
        let (is_pro, _) = select_effective_subscription(&rows, Utc::now());
        Ok(is_pro)
    }

    fn ai_search_limit_for(&self, is_pro: bool) -> i32 {
        if is_pro {
            self.config.pro_ai_search_limit
        } else {
            self.config.free_ai_search_limit
        }
    }
}

/// Selects the effective subscription driving a user's entitlements at timestamp `now`.
///
/// Precedence order:
/// 1. Active paid subscriptions (`polar`, `apple`, `google`) granting Pro access — always take
///    precedence over complimentary `early_adopter` grants once a real subscription is active.
/// 2. Active complimentary `early_adopter` grant whose period has not ended.
/// 3. Otherwise the user is on `Free`, returning the most recently updated historical subscription
///    (if any) for UI context.
pub fn select_effective_subscription<'a>(
    rows: &'a [SubscriptionRow],
    now: DateTime<Utc>,
) -> (bool, Option<&'a SubscriptionRow>) {
    if let Some(paid) = find_active_paid_subscription(rows, now) {
        return (true, Some(paid));
    }

    if let Some(early) = rows
        .iter()
        .filter(|row| {
            row.provider_kind() == BillingProviderKind::EarlyAdopter && row.grants_pro_at(now)
        })
        .max_by_key(|row| (row.current_period_end, row.updated_at))
    {
        return (true, Some(early));
    }

    let fallback = rows
        .iter()
        .max_by_key(|row| (row.provider_kind().is_paid_provider(), row.updated_at));
    (false, fallback)
}

fn find_active_paid_subscription<'a>(
    rows: &'a [SubscriptionRow],
    now: DateTime<Utc>,
) -> Option<&'a SubscriptionRow> {
    rows.iter()
        .filter(|row| row.provider_kind().is_paid_provider() && row.grants_pro_at(now))
        .max_by_key(|row| {
            let status_rank = match row.status_kind() {
                SubscriptionStatus::Active => 4,
                SubscriptionStatus::Trialing => 3,
                SubscriptionStatus::PastDue => 2,
                SubscriptionStatus::Canceled => 1,
                SubscriptionStatus::Expired => 0,
            };
            (status_rank, row.current_period_end, row.updated_at)
        })
}

/// Validates that an optional checkout redirect URL shares the exact scheme, host, and port
/// of `FRONTEND_URL`, preventing open-redirect abuse.
pub fn validate_frontend_redirect_url(
    raw: &str,
    frontend_url: &str,
    field_name: &'static str,
) -> Result<String, BillingError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(BillingError::BadRequest(format!(
            "{field_name} cannot be empty."
        )));
    }
    let candidate = Url::parse(trimmed).map_err(|_| {
        BillingError::BadRequest(format!("{field_name} must be a valid absolute URL."))
    })?;
    let expected = Url::parse(frontend_url).map_err(|_| {
        BillingError::BadRequest("Server FRONTEND_URL is misconfigured.".to_owned())
    })?;

    if candidate.scheme() != expected.scheme()
        || candidate.host_str() != expected.host_str()
        || candidate.port_or_known_default() != expected.port_or_known_default()
    {
        return Err(BillingError::BadRequest(format!(
            "{field_name} must match the application origin."
        )));
    }
    if !candidate.username().is_empty() || candidate.password().is_some() {
        return Err(BillingError::BadRequest(format!(
            "{field_name} must not contain credentials."
        )));
    }

    Ok(trimmed.to_owned())
}

/// Formats `now` as UTC `YYYY-MM` for monthly quota bucketing.
pub fn utc_period_ym(now: DateTime<Utc>) -> String {
    format!("{:04}-{:02}", now.year(), now.month())
}

/// Computes the start of the next UTC calendar month (`YYYY-MM-01T00:00:00Z`).
pub fn next_utc_month_start(now: DateTime<Utc>) -> DateTime<Utc> {
    let (year, month) = if now.month() == 12 {
        (now.year() + 1, 1)
    } else {
        (now.year(), now.month() + 1)
    };
    Utc.with_ymd_and_hms(year, month, 1, 0, 0, 0)
        .single()
        .expect("first day of month is always a valid UTC timestamp")
}

async fn list_user_subscriptions(
    pool: &PgPool,
    user_id: i64,
) -> Result<Vec<SubscriptionRow>, sqlx::Error> {
    sqlx::query_as::<_, SubscriptionRow>(
        r#"
        SELECT id,
               provider,
               provider_subscription_id,
               plan,
               status,
               current_period_start,
               current_period_end,
               cancel_at_period_end,
               discount_percent,
               discount_ends_at,
               updated_at
        FROM billing_subscriptions
        WHERE user_id = $1
        ORDER BY updated_at DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

async fn get_monthly_usage(
    pool: &PgPool,
    user_id: i64,
    period_ym: &str,
    metric: &str,
) -> Result<i32, sqlx::Error> {
    let count: Option<i32> = sqlx::query_scalar(
        r#"
        SELECT used_count
        FROM billing_usage_monthly
        WHERE user_id = $1 AND period_ym = $2 AND metric = $3
        "#,
    )
    .bind(user_id)
    .bind(period_ym)
    .bind(metric)
    .fetch_optional(pool)
    .await?;
    Ok(count.unwrap_or(0))
}

async fn count_manual_collections(pool: &PgPool, user_id: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM collections
        WHERE user_id = $1 AND source = 'manual'
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await
}

async fn user_exists(pool: &PgPool, user_id: i64) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE id = $1)")
        .bind(user_id)
        .fetch_one(pool)
        .await
}

async fn get_billing_customer_id(
    pool: &PgPool,
    user_id: i64,
    provider: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(
        r#"
        SELECT provider_customer_id
        FROM billing_customers
        WHERE user_id = $1 AND provider = $2
        "#,
    )
    .bind(user_id)
    .bind(provider)
    .fetch_optional(pool)
    .await
}

async fn find_user_id_by_billing_customer(
    pool: &PgPool,
    provider: &str,
    provider_customer_id: &str,
) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar(
        r#"
        SELECT user_id
        FROM billing_customers
        WHERE provider = $1 AND provider_customer_id = $2
        "#,
    )
    .bind(provider)
    .bind(provider_customer_id)
    .fetch_optional(pool)
    .await
}

async fn upsert_billing_customer(
    pool: &PgPool,
    user_id: i64,
    provider: &str,
    provider_customer_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO billing_customers (user_id, provider, provider_customer_id, created_at, updated_at)
        VALUES ($1, $2, $3, NOW(), NOW())
        ON CONFLICT (user_id, provider) DO UPDATE
        SET provider_customer_id = EXCLUDED.provider_customer_id,
            updated_at = NOW()
        "#,
    )
    .bind(user_id)
    .bind(provider)
    .bind(provider_customer_id)
    .execute(pool)
    .await?;
    Ok(())
}

async fn upsert_subscription(
    pool: &PgPool,
    user_id: i64,
    sub: &NormalizedSubscription,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO billing_subscriptions (
            user_id,
            provider,
            provider_subscription_id,
            product_id,
            plan,
            status,
            current_period_start,
            current_period_end,
            cancel_at_period_end,
            discount_percent,
            discount_ends_at,
            raw_payload,
            created_at,
            updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
        ON CONFLICT (provider, provider_subscription_id) DO UPDATE
        SET user_id = EXCLUDED.user_id,
            product_id = COALESCE(EXCLUDED.product_id, billing_subscriptions.product_id),
            plan = EXCLUDED.plan,
            status = EXCLUDED.status,
            current_period_start = COALESCE(EXCLUDED.current_period_start, billing_subscriptions.current_period_start),
            current_period_end = COALESCE(EXCLUDED.current_period_end, billing_subscriptions.current_period_end),
            cancel_at_period_end = EXCLUDED.cancel_at_period_end,
            discount_percent = COALESCE(EXCLUDED.discount_percent, billing_subscriptions.discount_percent),
            discount_ends_at = COALESCE(EXCLUDED.discount_ends_at, billing_subscriptions.discount_ends_at),
            raw_payload = COALESCE(EXCLUDED.raw_payload, billing_subscriptions.raw_payload),
            updated_at = NOW()
        "#,
    )
    .bind(user_id)
    .bind(sub.provider.as_str())
    .bind(&sub.provider_subscription_id)
    .bind(&sub.product_id)
    .bind(sub.plan.as_str())
    .bind(sub.status.as_str())
    .bind(sub.current_period_start)
    .bind(sub.current_period_end)
    .bind(sub.cancel_at_period_end)
    .bind(sub.discount_percent)
    .bind(sub.discount_ends_at)
    .bind(&sub.raw_payload)
    .execute(pool)
    .await?;
    Ok(())
}

/// Marks locally-active subscriptions for `providers` that are no longer reported by an
/// authoritative full-state sync snapshot as `expired`.
async fn expire_absent_provider_subscriptions(
    pool: &PgPool,
    user_id: i64,
    providers: &[&str],
    present_subscription_ids: &[String],
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        UPDATE billing_subscriptions
        SET status = 'expired',
            cancel_at_period_end = TRUE,
            updated_at = NOW()
        WHERE user_id = $1
          AND provider = ANY($2)
          AND status IN ('active', 'trialing', 'past_due')
          AND NOT (provider_subscription_id = ANY($3))
        "#,
    )
    .bind(user_id)
    .bind(providers)
    .bind(present_subscription_ids)
    .execute(pool)
    .await?;
    Ok(())
}

/// Records a webhook event ID atomically; returns `true` if newly seen and `false` if duplicate.
async fn record_webhook_event(
    pool: &PgPool,
    provider: &str,
    event_id: &str,
    event_type: &str,
) -> Result<bool, sqlx::Error> {
    let inserted: Option<String> = sqlx::query_scalar(
        r#"
        INSERT INTO billing_webhook_events (provider, event_id, event_type, received_at)
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (provider, event_id) DO NOTHING
        RETURNING event_id
        "#,
    )
    .bind(provider)
    .bind(event_id)
    .bind(event_type)
    .fetch_optional(pool)
    .await?;
    Ok(inserted.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn make_sub(
        provider: &str,
        status: &str,
        period_end: Option<DateTime<Utc>>,
    ) -> SubscriptionRow {
        let now = Utc::now();
        SubscriptionRow {
            id: Uuid::new_v4(),
            provider: provider.to_owned(),
            provider_subscription_id: format!("{provider}-sub"),
            plan: "pro".to_owned(),
            status: status.to_owned(),
            current_period_start: Some(now - Duration::days(1)),
            current_period_end: period_end,
            cancel_at_period_end: false,
            discount_percent: None,
            discount_ends_at: None,
            updated_at: now,
        }
    }

    #[test]
    fn paid_subscription_takes_precedence_over_early_adopter_grant() {
        let now = Utc::now();
        let early = make_sub("early_adopter", "active", Some(now + Duration::days(300)));
        let polar = make_sub("polar", "active", Some(now + Duration::days(30)));
        let rows = [early, polar.clone()];

        let (is_pro, selected) = select_effective_subscription(&rows, now);
        assert!(is_pro);
        assert_eq!(selected.unwrap().id, polar.id);
        assert_eq!(
            selected.unwrap().provider_kind(),
            BillingProviderKind::Polar
        );
    }

    #[test]
    fn early_adopter_grant_provides_pro_until_expiration() {
        let now = Utc::now();
        let active_rows = [make_sub(
            "early_adopter",
            "active",
            Some(now + Duration::days(10)),
        )];
        let (is_pro, selected) = select_effective_subscription(&active_rows, now);
        assert!(is_pro);
        assert_eq!(
            selected.unwrap().provider_kind(),
            BillingProviderKind::EarlyAdopter
        );

        let expired_rows = [make_sub(
            "early_adopter",
            "active",
            Some(now - Duration::seconds(5)),
        )];
        let (is_pro_expired, _) = select_effective_subscription(&expired_rows, now);
        assert!(!is_pro_expired);
    }

    #[test]
    fn canceled_subscription_retains_access_until_period_end_while_expired_revokes_immediately() {
        let now = Utc::now();
        let canceled_active_period =
            make_sub("apple", "canceled", Some(now + Duration::days(5)));
        assert!(canceled_active_period.grants_pro_at(now));

        let canceled_past_period =
            make_sub("apple", "canceled", Some(now - Duration::minutes(1)));
        assert!(!canceled_past_period.grants_pro_at(now));

        let expired_future_date =
            make_sub("polar", "expired", Some(now + Duration::days(20)));
        assert!(!expired_future_date.grants_pro_at(now));
    }

    #[test]
    fn validates_frontend_redirect_urls_strictly() {
        let origin = "https://savescentral.app";
        assert_eq!(
            validate_frontend_redirect_url(
                "https://savescentral.app/settings?billing=success",
                origin,
                "success_url"
            )
            .unwrap(),
            "https://savescentral.app/settings?billing=success"
        );

        // Reject cross-origin, scheme downgrade, port mismatch, and embedded credentials.
        assert!(
            validate_frontend_redirect_url("https://evil.example/steal", origin, "success_url")
                .is_err()
        );
        assert!(
            validate_frontend_redirect_url("http://savescentral.app/settings", origin, "return_url")
                .is_err()
        );
        assert!(
            validate_frontend_redirect_url(
                "https://savescentral.app:8443/settings",
                origin,
                "return_url"
            )
            .is_err()
        );
        assert!(
            validate_frontend_redirect_url(
                "https://user:pass@savescentral.app/settings",
                origin,
                "return_url"
            )
            .is_err()
        );
    }

    #[test]
    fn computes_utc_period_ym_and_next_month_reset() {
        let dec = Utc.with_ymd_and_hms(2026, 12, 26, 23, 0, 0).unwrap();
        assert_eq!(utc_period_ym(dec), "2026-12");
        assert_eq!(
            next_utc_month_start(dec),
            Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0).unwrap()
        );

        let mar = Utc.with_ymd_and_hms(2026, 3, 15, 10, 30, 0).unwrap();
        assert_eq!(utc_period_ym(mar), "2026-03");
        assert_eq!(
            next_utc_month_start(mar),
            Utc.with_ymd_and_hms(2026, 4, 1, 0, 0, 0).unwrap()
        );
    }
}
