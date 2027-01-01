//! Multi-provider subscription billing, entitlement evaluation, and monthly quota enforcement.
//!
//! Coordinates Polar (web Merchant of Record), RevenueCat (iOS App Store & Google Play IAP),
//! and complimentary `early_adopter` grants behind a single domain service.

pub mod polar;
pub mod provider;
pub mod revenuecat;

use self::{
    polar::{
        PolarClient, parse_polar_webhook_event, polar_subscription_matches_product,
        verify_polar_webhook_signature,
    },
    provider::{
        BillingCheckoutProvider, BillingSyncProvider, CheckoutInput, CheckoutSessionResult,
        NormalizedSubscription, PortalInput, PortalSessionResult, ProviderSyncOutcome,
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
use serde_json::Value;
use sqlx::{PgConnection, PgExecutor, PgPool};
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
    pub multi_account_enabled: bool,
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

/// Parameters for creating a Polar hosted checkout session from an HTTP route.
#[derive(Debug, Clone, Copy)]
pub struct CreateCheckoutParams<'a> {
    pub frontend_url: &'a str,
    pub user_id: i64,
    pub email: &'a str,
    pub name: Option<&'a str>,
    pub success_url: Option<&'a str>,
    pub return_url: Option<&'a str>,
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
    NotFound(String),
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
            Self::BadRequest(msg) | Self::NotFound(msg) => f.write_str(msg),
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
                multi_account_enabled: is_pro,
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
            "multi_account" => {
                "Adding or syncing an Alt social media account requires Saves Central Pro."
                    .to_owned()
            }
            _ => "This feature requires Saves Central Pro.".to_owned(),
        };
        Err(BillingError::ProRequired { feature, message })
    }

    /// Enforces Pro entitlement for write operations targeting an `alt` platform account.
    ///
    /// The `main` slot is always writable on Free and Pro plans. When a Pro subscription expires,
    /// existing `alt` accounts remain readable, renameable, and deletable, while new imports,
    /// syncs, quick saves, and manual collection mutations into `alt` require Pro.
    pub async fn require_account_write_entitlement(
        &self,
        pool: &PgPool,
        user_id: i64,
        account_slot: &str,
    ) -> Result<(), BillingError> {
        if account_slot == crate::repositories::platform_accounts::SLOT_ALT {
            self.require_pro_entitlement(pool, user_id, "multi_account")
                .await
        } else {
            Ok(())
        }
    }

    /// Transaction-scoped variant of [`Self::require_account_write_entitlement`] for write paths
    /// that already hold an active PostgreSQL transaction (such as manual collection creation).
    pub async fn require_account_write_entitlement_in_tx(
        &self,
        conn: &mut PgConnection,
        user_id: i64,
        account_slot: &str,
    ) -> Result<(), BillingError> {
        if account_slot != crate::repositories::platform_accounts::SLOT_ALT {
            return Ok(());
        }
        let rows = list_user_subscriptions(&mut *conn, user_id).await?;
        let (is_pro, _) = select_effective_subscription(&rows, Utc::now());
        if is_pro {
            return Ok(());
        }
        Err(BillingError::ProRequired {
            feature: "multi_account",
            message: "Adding or syncing an Alt social media account requires Saves Central Pro."
                .to_owned(),
        })
    }

    /// Enforces the Free account manual-collection cap (`source = 'manual'`) inside an active
    /// database transaction holding the per-user quota advisory lock.
    ///
    /// Imported and synced collections (`source != 'manual'`) are never capped.
    pub async fn check_manual_collection_limit_in_tx(
        &self,
        conn: &mut PgConnection,
        user_id: i64,
    ) -> Result<(), BillingError> {
        let rows = list_user_subscriptions(&mut *conn, user_id).await?;
        let (is_pro, _) = select_effective_subscription(&rows, Utc::now());
        if is_pro {
            return Ok(());
        }
        let used = count_manual_collections(&mut *conn, user_id).await?;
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

        if limit <= 0 {
            return Err(BillingError::AiSearchLimitReached {
                is_pro,
                limit,
                resets_at,
            });
        }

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
        params: CreateCheckoutParams<'_>,
    ) -> Result<CheckoutSessionResult, BillingError> {
        let polar = self.polar.as_ref().ok_or_else(|| {
            BillingError::ProviderUnavailable(
                "Web checkout is not configured on this server.".to_owned(),
            )
        })?;

        let now = Utc::now();
        let rows = list_user_subscriptions(pool, params.user_id).await?;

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

        let validated_success_url = match params.success_url {
            Some(raw) => validate_frontend_redirect_url(raw, params.frontend_url, "success_url")?,
            None => format!(
                "{}/settings?billing=success&checkout_id={{CHECKOUT_ID}}",
                params.frontend_url
            ),
        };
        let validated_return_url = match params.return_url {
            Some(raw) => validate_frontend_redirect_url(raw, params.frontend_url, "return_url")?,
            None => format!("{}/settings", params.frontend_url),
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
                user_id: params.user_id,
                email: params.email.to_owned(),
                name: params.name.map(str::to_owned),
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
    ///
    /// When `target` is `None` (sync all configured providers), a remote outage on one provider
    /// does not fail the entire sync as long as another configured provider succeeds (including a
    /// clean `404` meaning the user has no account on that store).
    pub async fn sync_subscriptions(
        &self,
        pool: &PgPool,
        user_id: i64,
        target: Option<SyncProviderTarget>,
    ) -> Result<BillingStatusResponse, BillingError> {
        let sync_polar = matches!(target, None | Some(SyncProviderTarget::Polar));
        let sync_rc = matches!(target, None | Some(SyncProviderTarget::Revenuecat));
        let mut attempted = 0usize;
        let mut succeeded = 0usize;
        let mut first_remote_error: Option<BillingError> = None;

        if sync_polar && let Some(polar) = self.polar.as_ref() {
            attempted += 1;
            match polar.sync_customer_subscriptions(user_id).await {
                Ok(outcome) => {
                    persist_provider_sync_outcome(pool, user_id, "polar", &["polar"], &outcome)
                        .await?;
                    succeeded += 1;
                }
                Err(error) if target.is_some() => return Err(error),
                Err(error) => {
                    tracing::warn!(
                        user_id,
                        provider = "polar",
                        error = %error,
                        "Polar sync failed during multi-provider reconciliation; continuing with remaining providers"
                    );
                    if first_remote_error.is_none() {
                        first_remote_error = Some(error);
                    }
                }
            }
        } else if target == Some(SyncProviderTarget::Polar) {
            return Err(BillingError::ProviderUnavailable(
                "Polar billing sync is not configured on this server.".to_owned(),
            ));
        }

        if sync_rc && let Some(rc) = self.revenuecat.as_ref() {
            if rc.can_sync_via_api() {
                attempted += 1;
                match rc.sync_customer_subscriptions(user_id).await {
                    Ok(outcome) => {
                        persist_provider_sync_outcome(
                            pool,
                            user_id,
                            "revenuecat",
                            &["apple", "google"],
                            &outcome,
                        )
                        .await?;
                        succeeded += 1;
                    }
                    Err(error) if target.is_some() => return Err(error),
                    Err(error) => {
                        tracing::warn!(
                            user_id,
                            provider = "revenuecat",
                            error = %error,
                            "RevenueCat sync failed during multi-provider reconciliation; continuing with remaining providers"
                        );
                        if first_remote_error.is_none() {
                            first_remote_error = Some(error);
                        }
                    }
                }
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

        resolve_multi_provider_sync_errors(attempted, succeeded, first_remote_error)?;
        self.get_status(pool, user_id).await
    }

    /// Verifies, deduplicates, and processes a Polar webhook delivery inside a single atomic
    /// PostgreSQL transaction so failed upserts roll back deduplication and allow retries.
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
        let mut parsed = parse_polar_webhook_event(raw_body)?;

        let expected_product_id = self.config.polar.as_ref().map(|p| p.product_id.as_str());
        for sub in &mut parsed.subscriptions {
            if sub.event_timestamp.is_none() {
                sub.event_timestamp = Some(verified.webhook_timestamp);
            }
        }
        let mut matching_subscriptions = Vec::with_capacity(parsed.subscriptions.len());
        for sub in parsed.subscriptions {
            if polar_subscription_matches_product(sub.product_id.as_deref(), expected_product_id) {
                matching_subscriptions.push(sub);
            } else {
                tracing::warn!(
                    webhook_id = %verified.webhook_id,
                    event_type = %parsed.event_type,
                    subscription_id = %sub.provider_subscription_id,
                    received_product_id = ?sub.product_id,
                    expected_product_id = ?expected_product_id,
                    "Ignoring Polar webhook subscription for unrelated product_id"
                );
            }
        }

        let mut tx = pool.begin().await?;

        let is_new = record_webhook_event(
            &mut *tx,
            "polar",
            &verified.webhook_id,
            &parsed.event_type,
        )
        .await?;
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
                Some(cust_id) => {
                    find_user_id_by_billing_customer(&mut *tx, "polar", cust_id).await?
                }
                None => None,
            },
        };

        if let Some(refund) = parsed.order_refund.as_ref() {
            // Polar separates invoice refunds (`order.refunded`) from subscription termination
            // (`subscription.revoked`). Log for billing audit without prematurely revoking access.
            if let Some(uid) = user_id
                && user_exists(&mut *tx, uid).await?
                && let Some(customer_id) = parsed.provider_customer_id.as_deref()
            {
                upsert_billing_customer(&mut *tx, uid, "polar", customer_id).await?;
            }
            tx.commit().await?;
            tracing::info!(
                user_id = ?user_id,
                webhook_id = %verified.webhook_id,
                order_id = %refund.order_id,
                subscription_id = ?refund.subscription_id,
                product_id = ?refund.product_id,
                refund_status = ?refund.status,
                refunded_amount = ?refund.refunded_amount,
                total_amount = ?refund.total_amount,
                "Recorded Polar order.refunded event (subscription revocation handled by subscription.revoked)"
            );
            return Ok(());
        }

        let Some(user_id) = user_id else {
            tx.commit().await?;
            tracing::warn!(
                webhook_id = %verified.webhook_id,
                event_type = %parsed.event_type,
                provider_customer_id = ?parsed.provider_customer_id,
                "Polar webhook could not be matched to a local user"
            );
            return Ok(());
        };

        if !user_exists(&mut *tx, user_id).await? {
            tx.commit().await?;
            tracing::warn!(
                user_id,
                webhook_id = %verified.webhook_id,
                "Polar webhook referenced non-existent user; skipping"
            );
            return Ok(());
        }

        if let Some(customer_id) = parsed.provider_customer_id.as_deref() {
            upsert_billing_customer(&mut *tx, user_id, "polar", customer_id).await?;
        }

        for sub in &matching_subscriptions {
            upsert_subscription(&mut tx, user_id, sub).await?;
        }

        if parsed.is_customer_state_snapshot {
            let active_ids: Vec<String> = matching_subscriptions
                .iter()
                .map(|sub| sub.provider_subscription_id.clone())
                .collect();
            expire_absent_provider_subscriptions(
                &mut *tx,
                user_id,
                &["polar"],
                &active_ids,
                false,
            )
            .await?;
        }

        tx.commit().await?;

        tracing::info!(
            user_id,
            webhook_id = %verified.webhook_id,
            event_type = %parsed.event_type,
            subscription_count = matching_subscriptions.len(),
            "Processed Polar webhook event"
        );
        Ok(())
    }

    /// Verifies, deduplicates, and processes a RevenueCat webhook delivery atomically so
    /// failed database mutations roll back deduplication and allow RevenueCat retries.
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

        if matches!(parsed.event_type.as_str(), "TRANSFER" | "SUBSCRIBER_ALIAS") {
            return self
                .handle_revenuecat_transfer_or_alias(pool, &parsed)
                .await;
        }

        let mut tx = pool.begin().await?;

        let is_new = record_webhook_event(
            &mut *tx,
            "revenuecat",
            &parsed.event_id,
            &parsed.event_type,
        )
        .await?;
        if !is_new {
            tracing::debug!(
                event_id = %parsed.event_id,
                event_type = %parsed.event_type,
                "Ignoring duplicate RevenueCat webhook event"
            );
            return Ok(());
        }

        let Some(user_id) = parsed.user_id else {
            tx.commit().await?;
            tracing::warn!(
                event_id = %parsed.event_id,
                event_type = %parsed.event_type,
                "RevenueCat webhook did not include a numeric user ID; skipping"
            );
            return Ok(());
        };

        if !user_exists(&mut *tx, user_id).await? {
            tx.commit().await?;
            tracing::warn!(
                user_id,
                event_id = %parsed.event_id,
                "RevenueCat webhook referenced non-existent user; skipping"
            );
            return Ok(());
        }

        if let Some(sub) = parsed.subscription.as_ref() {
            if let Some(cust_id) = sub.provider_customer_id.as_deref() {
                upsert_billing_customer(&mut *tx, user_id, "revenuecat", cust_id).await?;
            }
            upsert_subscription(&mut tx, user_id, sub).await?;
        }

        tx.commit().await?;

        tracing::info!(
            user_id,
            event_id = %parsed.event_id,
            event_type = %parsed.event_type,
            "Processed RevenueCat webhook event"
        );
        Ok(())
    }

    async fn handle_revenuecat_transfer_or_alias(
        &self,
        pool: &PgPool,
        parsed: &revenuecat::ParsedRevenueCatWebhookEvent,
    ) -> Result<(), BillingError> {
        let mut sync_targets = Vec::new();
        if parsed.event_type == "TRANSFER" {
            for &uid in &parsed.transferred_from_user_ids {
                if !sync_targets.contains(&uid) {
                    sync_targets.push(uid);
                }
            }
            for &uid in &parsed.transferred_to_user_ids {
                if !sync_targets.contains(&uid) {
                    sync_targets.push(uid);
                }
            }
        } else if let Some(uid) = parsed.user_id {
            sync_targets.push(uid);
        }

        // If RevenueCat REST API sync is configured, fetch authoritative state for each affected
        // local user BEFORE opening the DB transaction so transactions never span HTTP calls and
        // transient API errors leave the webhook unrecorded for retry.
        let mut prefetched_outcomes: Vec<(i64, ProviderSyncOutcome)> = Vec::new();
        let using_api_sync = self
            .revenuecat
            .as_ref()
            .is_some_and(RevenueCatClient::can_sync_via_api);

        if using_api_sync && !sync_targets.is_empty() {
            if webhook_event_exists(pool, "revenuecat", &parsed.event_id).await? {
                tracing::debug!(
                    event_id = %parsed.event_id,
                    event_type = %parsed.event_type,
                    "Ignoring duplicate RevenueCat transfer/alias webhook event"
                );
                return Ok(());
            }

            let rc = self
                .revenuecat
                .as_ref()
                .expect("checked using_api_sync above");
            for &uid in &sync_targets {
                if user_exists(pool, uid).await? {
                    let outcome = rc.sync_customer_subscriptions(uid).await?;
                    prefetched_outcomes.push((uid, outcome));
                }
            }
        }

        let mut tx = pool.begin().await?;
        let is_new = record_webhook_event(
            &mut *tx,
            "revenuecat",
            &parsed.event_id,
            &parsed.event_type,
        )
        .await?;
        if !is_new {
            tracing::debug!(
                event_id = %parsed.event_id,
                event_type = %parsed.event_type,
                "Ignoring duplicate RevenueCat transfer/alias webhook event"
            );
            return Ok(());
        }

        if using_api_sync {
            for (uid, outcome) in &prefetched_outcomes {
                apply_provider_sync_outcome_in_tx(
                    &mut tx,
                    *uid,
                    "revenuecat",
                    &["apple", "google"],
                    outcome,
                    true,
                )
                .await?;
            }
        } else if parsed.event_type == "TRANSFER" {
            // Webhook-only mode (no RevenueCat API key): immediately expire store subscriptions
            // on the source user(s) so transferred entitlements never leave orphaned Pro access.
            let providers: &[&str] = match parsed.transfer_provider {
                Some(provider) => &[provider.as_str()],
                None => &["apple", "google"],
            };
            for &from_uid in &parsed.transferred_from_user_ids {
                if parsed.transferred_to_user_ids.contains(&from_uid) {
                    continue;
                }
                if user_exists(&mut *tx, from_uid).await? {
                    expire_absent_provider_subscriptions(&mut *tx, from_uid, providers, &[], true)
                        .await?;
                }
            }
        }

        tx.commit().await?;

        tracing::info!(
            event_id = %parsed.event_id,
            event_type = %parsed.event_type,
            transferred_from = ?parsed.transferred_from_user_ids,
            transferred_to = ?parsed.transferred_to_user_ids,
            synced_users = prefetched_outcomes.len(),
            "Processed RevenueCat transfer/alias webhook event"
        );
        Ok(())
    }

    /// Revokes all active, trialing, past-due, and canceled-pending Polar subscriptions before
    /// permanently deleting a user account.
    ///
    /// Returns an error if Polar is configured and revocation fails so the account is never
    /// deleted while billing remains active.
    pub async fn revoke_active_polar_subscriptions(
        &self,
        pool: &PgPool,
        user_id: i64,
    ) -> Result<(), BillingError> {
        let now = Utc::now();
        let rows = list_user_subscriptions(pool, user_id).await?;
        let revocable_polar: Vec<&SubscriptionRow> = rows
            .iter()
            .filter(|row| should_revoke_polar_subscription_on_deletion(row, now))
            .collect();

        if revocable_polar.is_empty() {
            return Ok(());
        }

        let Some(polar) = self.polar.as_ref() else {
            tracing::warn!(
                user_id,
                subscription_count = revocable_polar.len(),
                "User has revocable Polar subscription(s) during account deletion, but Polar API credentials are not configured"
            );
            return Ok(());
        };

        for row in revocable_polar {
            polar
                .revoke_subscription(&row.provider_subscription_id)
                .await
                .map_err(|error| {
                    tracing::error!(
                        user_id,
                        polar_subscription_id = %row.provider_subscription_id,
                        error = %error,
                        "Failed to revoke Polar subscription before account deletion"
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
                previous_status = %row.status,
                "Revoked Polar subscription prior to account deletion"
            );
        }

        Ok(())
    }

    /// Returns `true` when the user currently holds an active Pro entitlement (including active
    /// paid subscriptions and complimentary `early_adopter` founding-member grants).
    pub async fn is_user_pro(&self, pool: &PgPool, user_id: i64) -> Result<bool, BillingError> {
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

/// Returns `true` when a Polar subscription row must be revoked with Polar prior to account
/// deletion. Covers active, trialing, past-due, and canceled-pending (still within paid period)
/// Polar subscriptions so deleted users are never rebilled or left with dangling subscriptions.
pub fn should_revoke_polar_subscription_on_deletion(
    row: &SubscriptionRow,
    now: DateTime<Utc>,
) -> bool {
    if row.provider_kind() != BillingProviderKind::Polar {
        return false;
    }
    match row.status_kind() {
        SubscriptionStatus::Active
        | SubscriptionStatus::Trialing
        | SubscriptionStatus::PastDue => true,
        SubscriptionStatus::Canceled => row.current_period_end.is_none_or(|end| end > now),
        SubscriptionStatus::Expired => false,
    }
}

/// Decides whether a multi-provider sync (`target: None`) should surface a remote provider error.
///
/// If at least one configured provider succeeded, remote outages on other providers are logged
/// rather than failing the request; if every attempted provider failed, the error is propagated.
fn resolve_multi_provider_sync_errors(
    attempted: usize,
    succeeded: usize,
    first_remote_error: Option<BillingError>,
) -> Result<(), BillingError> {
    if attempted > 0 && succeeded == 0
        && let Some(err) = first_remote_error
    {
        return Err(err);
    }
    Ok(())
}

/// Selects the effective subscription driving a user's entitlements at timestamp `now`.
///
/// Precedence order:
/// 1. Active paid subscriptions (`polar`, `apple`, `google`) granting Pro access — always take
///    precedence over complimentary `early_adopter` grants once a real subscription is active.
/// 2. Active complimentary `early_adopter` grant whose period has not ended.
/// 3. Otherwise the user is on `Free`, returning the most recently updated historical subscription
///    (if any) for UI context.
pub fn select_effective_subscription(
    rows: &[SubscriptionRow],
    now: DateTime<Utc>,
) -> (bool, Option<&SubscriptionRow>) {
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

fn find_active_paid_subscription(
    rows: &[SubscriptionRow],
    now: DateTime<Utc>,
) -> Option<&SubscriptionRow> {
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
        || !hosts_match_with_optional_www(candidate.host_str(), expected.host_str())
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

/// Returns `true` if `candidate` matches `expected` directly or as its canonical apex/`www.` pair
/// (e.g. `saves-central.xyz` ↔ `www.saves-central.xyz`), while rejecting arbitrary subdomains.
fn hosts_match_with_optional_www(candidate: Option<&str>, expected: Option<&str>) -> bool {
    let (Some(cand), Some(exp)) = (candidate, expected) else {
        return false;
    };
    if cand.eq_ignore_ascii_case(exp) {
        return true;
    }
    let cand_apex = cand.strip_prefix("www.").unwrap_or(cand);
    let exp_apex = exp.strip_prefix("www.").unwrap_or(exp);
    // Require a real multi-label domain (at least one dot) so `www.localhost` is never accepted.
    cand_apex.contains('.') && cand_apex.eq_ignore_ascii_case(exp_apex)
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

async fn list_user_subscriptions<'e, E>(
    executor: E,
    user_id: i64,
) -> Result<Vec<SubscriptionRow>, sqlx::Error>
where
    E: PgExecutor<'e>,
{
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
    .fetch_all(executor)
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

async fn count_manual_collections<'e, E>(executor: E, user_id: i64) -> Result<i64, sqlx::Error>
where
    E: PgExecutor<'e>,
{
    sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM collections
        WHERE user_id = $1 AND source = 'manual'
        "#,
    )
    .bind(user_id)
    .fetch_one(executor)
    .await
}

async fn user_exists<'e, E>(executor: E, user_id: i64) -> Result<bool, sqlx::Error>
where
    E: PgExecutor<'e>,
{
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE id = $1)")
        .bind(user_id)
        .fetch_one(executor)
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

async fn find_user_id_by_billing_customer<'e, E>(
    executor: E,
    provider: &str,
    provider_customer_id: &str,
) -> Result<Option<i64>, sqlx::Error>
where
    E: PgExecutor<'e>,
{
    sqlx::query_scalar(
        r#"
        SELECT user_id
        FROM billing_customers
        WHERE provider = $1 AND provider_customer_id = $2
        "#,
    )
    .bind(provider)
    .bind(provider_customer_id)
    .fetch_optional(executor)
    .await
}

async fn upsert_billing_customer<'e, E>(
    executor: E,
    user_id: i64,
    provider: &str,
    provider_customer_id: &str,
) -> Result<(), sqlx::Error>
where
    E: PgExecutor<'e>,
{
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
    .execute(executor)
    .await?;
    Ok(())
}

/// Persists a single provider's sync outcome atomically inside one PostgreSQL transaction.
async fn persist_provider_sync_outcome(
    pool: &PgPool,
    user_id: i64,
    customer_provider: &str,
    subscription_providers: &[&str],
    outcome: &ProviderSyncOutcome,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    apply_provider_sync_outcome_in_tx(
        &mut tx,
        user_id,
        customer_provider,
        subscription_providers,
        outcome,
        false,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_provider_sync_outcome_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: i64,
    customer_provider: &str,
    subscription_providers: &[&str],
    outcome: &ProviderSyncOutcome,
    include_canceled_on_expire: bool,
) -> Result<(), sqlx::Error> {
    if let Some(customer_id) = outcome.provider_customer_id.as_deref() {
        upsert_billing_customer(&mut **tx, user_id, customer_provider, customer_id).await?;
    }
    let active_ids: Vec<String> = outcome
        .subscriptions
        .iter()
        .map(|sub| sub.provider_subscription_id.clone())
        .collect();
    for sub in &outcome.subscriptions {
        upsert_subscription(tx, user_id, sub).await?;
    }
    expire_absent_provider_subscriptions(
        &mut **tx,
        user_id,
        subscription_providers,
        &active_ids,
        include_canceled_on_expire,
    )
    .await?;
    Ok(())
}

/// Summary of an existing `billing_subscriptions` row used to guard against stale/out-of-order
/// webhook updates resurrecting revoked or expired subscriptions.
#[derive(Debug, Clone)]
pub struct ExistingSubscriptionState {
    pub provider: BillingProviderKind,
    pub status: SubscriptionStatus,
    pub event_timestamp: Option<DateTime<Utc>>,
    pub is_terminal_revocation: bool,
    pub updated_at: DateTime<Utc>,
}

/// Extracts event timestamp and terminal-revocation metadata from a previously stored raw payload.
pub fn extract_existing_subscription_state(
    provider: BillingProviderKind,
    status: SubscriptionStatus,
    raw_payload: Option<&Value>,
    updated_at: DateTime<Utc>,
) -> ExistingSubscriptionState {
    let mut event_timestamp: Option<DateTime<Utc>> = None;
    let mut is_terminal_revocation = false;

    if let Some(raw) = raw_payload {
        // Polar webhook payload metadata.
        if let Some(event_type) = raw.get("type").and_then(Value::as_str)
            && event_type == "subscription.revoked"
        {
            is_terminal_revocation = true;
        }
        if let Some(data_status) = raw
            .get("data")
            .and_then(|d| d.get("status"))
            .and_then(Value::as_str)
            && data_status.eq_ignore_ascii_case("revoked")
        {
            is_terminal_revocation = true;
        }
        event_timestamp = raw
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
            .map(|dt| dt.with_timezone(&Utc))
            .or_else(|| {
                raw.get("data")
                    .and_then(|d| d.get("modified_at").or_else(|| d.get("ended_at")))
                    .and_then(Value::as_str)
                    .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
                    .map(|dt| dt.with_timezone(&Utc))
            });

        // RevenueCat webhook payload metadata.
        if let Some(rc_event) = raw.get("event") {
            if rc_event
                .get("type")
                .and_then(Value::as_str)
                .is_some_and(|t| t == "CANCELLATION")
                && rc_event
                    .get("cancel_reason")
                    .and_then(Value::as_str)
                    .is_some_and(|r| r.eq_ignore_ascii_case("CUSTOMER_SUPPORT"))
            {
                is_terminal_revocation = true;
            }
            if event_timestamp.is_none() {
                event_timestamp = rc_event
                    .get("event_timestamp_ms")
                    .or_else(|| rc_event.get("purchased_at_ms"))
                    .and_then(Value::as_i64)
                    .and_then(|ms| Utc.timestamp_millis_opt(ms).single());
            }
        }
    }

    ExistingSubscriptionState {
        provider,
        status,
        event_timestamp,
        is_terminal_revocation,
        updated_at,
    }
}

/// Determines whether an incoming subscription update should overwrite an existing row.
///
/// Guarantees:
/// - Authoritative REST API syncs always reconcile the stored state.
/// - A terminally revoked Polar subscription (`subscription.revoked`) can never be resurrected by
///   delayed or out-of-order webhooks (Polar creates a new subscription ID on resubscribe).
/// - A paused Polar subscription (`subscription.paused`) is *not* terminally revoked and may be
///   restored by a newer `subscription.resumed` webhook.
/// - Stale webhooks carrying an older provider timestamp than the stored state are ignored.
pub fn should_apply_subscription_update(
    existing: &ExistingSubscriptionState,
    incoming: &NormalizedSubscription,
) -> bool {
    if incoming.is_authoritative_sync {
        return true;
    }

    // A terminal revocation (Polar `subscription.revoked` or RevenueCat refund revocation)
    // always terminates a non-expired subscription even if provider timestamps have minor skew.
    if incoming.is_terminal_revocation && existing.status != SubscriptionStatus::Expired {
        return true;
    }

    // Polar revocations are irreversible for a given subscription ID.
    if existing.provider == BillingProviderKind::Polar
        && existing.is_terminal_revocation
        && incoming.status != SubscriptionStatus::Expired
    {
        return false;
    }

    // Reject stale webhooks whose provider timestamp is strictly older than the stored event.
    if let (Some(incoming_ts), Some(existing_ts)) =
        (incoming.event_timestamp, existing.event_timestamp)
        && incoming_ts < existing_ts
    {
        return false;
    }

    // If the stored row is already expired (e.g. via terminal revocation or prior sync) and the
    // incoming webhook tries to restore access with a timestamp older than the DB row update (or
    // with no timestamp after a terminal revocation), reject it.
    if existing.status == SubscriptionStatus::Expired
        && incoming.status != SubscriptionStatus::Expired
    {
        if existing.is_terminal_revocation && incoming.event_timestamp.is_none() {
            return false;
        }
        if existing.event_timestamp.is_none()
            && let Some(incoming_ts) = incoming.event_timestamp
            && incoming_ts < existing.updated_at
        {
            return false;
        }
    }

    true
}

async fn upsert_subscription(
    conn: &mut PgConnection,
    user_id: i64,
    sub: &NormalizedSubscription,
) -> Result<(), sqlx::Error> {
    let existing_row: Option<(String, Option<Value>, DateTime<Utc>)> = sqlx::query_as(
        r#"
        SELECT status, raw_payload, updated_at
        FROM billing_subscriptions
        WHERE provider = $1 AND provider_subscription_id = $2
        FOR UPDATE
        "#,
    )
    .bind(sub.provider.as_str())
    .bind(&sub.provider_subscription_id)
    .fetch_optional(&mut *conn)
    .await?;

    if let Some((existing_status, existing_raw, existing_updated_at)) = existing_row {
        let existing_state = extract_existing_subscription_state(
            sub.provider,
            SubscriptionStatus::from_db(&existing_status),
            existing_raw.as_ref(),
            existing_updated_at,
        );
        if !should_apply_subscription_update(&existing_state, sub) {
            tracing::info!(
                user_id,
                provider = sub.provider.as_str(),
                provider_subscription_id = %sub.provider_subscription_id,
                existing_status = %existing_status,
                incoming_status = sub.status.as_str(),
                "Ignoring stale or out-of-order subscription update"
            );
            return Ok(());
        }
    }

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
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Marks locally-active subscriptions for `providers` that are no longer reported by an
/// authoritative full-state sync snapshot (or that were transferred away) as `expired`.
async fn expire_absent_provider_subscriptions<'e, E>(
    executor: E,
    user_id: i64,
    providers: &[&str],
    present_subscription_ids: &[String],
    include_canceled: bool,
) -> Result<(), sqlx::Error>
where
    E: PgExecutor<'e>,
{
    let statuses: &[&str] = if include_canceled {
        &["active", "trialing", "past_due", "canceled"]
    } else {
        &["active", "trialing", "past_due"]
    };
    sqlx::query(
        r#"
        UPDATE billing_subscriptions
        SET status = 'expired',
            cancel_at_period_end = TRUE,
            updated_at = NOW()
        WHERE user_id = $1
          AND provider = ANY($2)
          AND status = ANY($3)
          AND NOT (provider_subscription_id = ANY($4))
        "#,
    )
    .bind(user_id)
    .bind(providers)
    .bind(statuses)
    .bind(present_subscription_ids)
    .execute(executor)
    .await?;
    Ok(())
}

async fn webhook_event_exists<'e, E>(
    executor: E,
    provider: &str,
    event_id: &str,
) -> Result<bool, sqlx::Error>
where
    E: PgExecutor<'e>,
{
    sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM billing_webhook_events
            WHERE provider = $1 AND event_id = $2
        )
        "#,
    )
    .bind(provider)
    .bind(event_id)
    .fetch_one(executor)
    .await
}

/// Records a webhook event ID atomically; returns `true` if newly seen and `false` if duplicate.
async fn record_webhook_event<'e, E>(
    executor: E,
    provider: &str,
    event_id: &str,
    event_type: &str,
) -> Result<bool, sqlx::Error>
where
    E: PgExecutor<'e>,
{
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
    .fetch_optional(executor)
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
        // Allow canonical apex <-> www. equivalence (e.g. Vercel 308 redirect from apex to www).
        assert_eq!(
            validate_frontend_redirect_url(
                "https://www.savescentral.app/settings/billing?checkout=success",
                origin,
                "success_url"
            )
            .unwrap(),
            "https://www.savescentral.app/settings/billing?checkout=success"
        );
        // Reject arbitrary subdomains and www.localhost.
        assert!(
            validate_frontend_redirect_url(
                "https://evil.savescentral.app/settings",
                origin,
                "success_url"
            )
            .is_err()
        );
        assert!(
            validate_frontend_redirect_url(
                "http://www.localhost:3000/settings",
                "http://localhost:3000",
                "success_url"
            )
            .is_err()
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

    #[test]
    fn revokes_all_active_trialing_past_due_and_canceled_pending_polar_rows_on_deletion() {
        let now = Utc::now();
        assert!(should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "active", Some(now + Duration::days(10))),
            now
        ));
        assert!(should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "trialing", Some(now + Duration::days(5))),
            now
        ));
        assert!(should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "past_due", Some(now - Duration::days(1))),
            now
        ));
        assert!(should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "canceled", Some(now + Duration::days(5))),
            now
        ));
        assert!(should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "canceled", None),
            now
        ));
        assert!(!should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "canceled", Some(now - Duration::minutes(1))),
            now
        ));
        assert!(!should_revoke_polar_subscription_on_deletion(
            &make_sub("polar", "expired", Some(now + Duration::days(5))),
            now
        ));
        assert!(!should_revoke_polar_subscription_on_deletion(
            &make_sub("apple", "active", Some(now + Duration::days(10))),
            now
        ));
    }

    #[test]
    fn prevents_stale_or_out_of_order_webhooks_from_resurrecting_revoked_subscriptions() {
        let now = Utc::now();
        let t_old = now - Duration::minutes(5);
        let t_revoked = now - Duration::minutes(2);
        let t_newer = now - Duration::minutes(1);

        let revoked_payload = serde_json::json!({
            "type": "subscription.revoked",
            "timestamp": t_revoked.to_rfc3339(),
            "data": { "id": "sub_1", "status": "revoked" }
        });
        let existing_revoked = extract_existing_subscription_state(
            BillingProviderKind::Polar,
            SubscriptionStatus::Expired,
            Some(&revoked_payload),
            t_revoked,
        );
        assert!(existing_revoked.is_terminal_revocation);

        let make_incoming = |provider, status, ts, sync| NormalizedSubscription {
            provider,
            provider_subscription_id: "sub_1".to_owned(),
            provider_customer_id: Some("cust_1".to_owned()),
            product_id: Some("prod_pro".to_owned()),
            plan: BillingPlan::Pro,
            status,
            current_period_start: None,
            current_period_end: Some(now + Duration::days(30)),
            cancel_at_period_end: false,
            discount_percent: None,
            discount_ends_at: None,
            raw_payload: None,
            event_timestamp: ts,
            is_terminal_revocation: false,
            is_authoritative_sync: sync,
        };

        // Delayed subscription.active cannot resurrect a terminally revoked Polar subscription.
        assert!(!should_apply_subscription_update(
            &existing_revoked,
            &make_incoming(
                BillingProviderKind::Polar,
                SubscriptionStatus::Active,
                Some(t_old),
                false
            )
        ));
        assert!(!should_apply_subscription_update(
            &existing_revoked,
            &make_incoming(
                BillingProviderKind::Polar,
                SubscriptionStatus::Active,
                Some(t_newer),
                false
            )
        ));

        // Paused Polar subscription is NOT terminally revoked and CAN be resumed by a newer event.
        let paused_payload = serde_json::json!({
            "type": "subscription.paused",
            "timestamp": t_revoked.to_rfc3339(),
            "data": { "id": "sub_1", "status": "paused" }
        });
        let existing_paused = extract_existing_subscription_state(
            BillingProviderKind::Polar,
            SubscriptionStatus::Expired,
            Some(&paused_payload),
            t_revoked,
        );
        assert!(!existing_paused.is_terminal_revocation);
        assert!(should_apply_subscription_update(
            &existing_paused,
            &make_incoming(
                BillingProviderKind::Polar,
                SubscriptionStatus::Active,
                Some(t_newer),
                false
            )
        ));
        // But an older pre-pause active event must still be rejected.
        assert!(!should_apply_subscription_update(
            &existing_paused,
            &make_incoming(
                BillingProviderKind::Polar,
                SubscriptionStatus::Active,
                Some(t_old),
                false
            )
        ));

        // Authoritative REST sync always reconciles state.
        assert!(should_apply_subscription_update(
            &existing_revoked,
            &make_incoming(
                BillingProviderKind::Polar,
                SubscriptionStatus::Active,
                Some(now),
                true
            )
        ));
    }

    #[test]
    fn multi_provider_sync_tolerates_single_provider_outage_when_another_succeeds() {
        let rc_outage = BillingError::ProviderUpstream {
            provider: "revenuecat",
            status: 503,
            detail: "service unavailable".to_owned(),
        };
        assert!(resolve_multi_provider_sync_errors(2, 1, Some(rc_outage)).is_ok());

        let all_failed = BillingError::ProviderUpstream {
            provider: "polar",
            status: 502,
            detail: "bad gateway".to_owned(),
        };
        assert!(resolve_multi_provider_sync_errors(2, 0, Some(all_failed)).is_err());
        assert!(resolve_multi_provider_sync_errors(0, 0, None).is_ok());
    }
}
