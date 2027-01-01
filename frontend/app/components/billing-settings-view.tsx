"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { Progress } from "@/components/ui/progress";
import {
  BillingApiError,
  createBillingCheckout,
  createBillingPortalSession,
  getBillingStatus,
  syncBillingStatus,
  type BillingStatusResponse,
  type BillingSubscriptionSummary,
} from "../lib/billing-api";
import {
  publishBillingStatus,
  useBillingStatus,
} from "../hooks/use-billing-status";
import { ProBadge } from "./pro-badge";
import { useSettingsUser } from "./settings-shell";

const FREE_FEATURES = [
  "Unlimited archive imports (Instagram, YouTube, Pinterest, TikTok)",
  "X OAuth bookmark sync (Pinterest OAuth coming soon)",
  "Full-library keyword search",
  "10 Gemini AI searches / month",
  "Up to 5 manual collections",
] as const;

const PRO_FEATURES = [
  "Everything in Free",
  "200 Gemini AI searches / month",
  "Multiple social accounts (Main + Alt per platform)",
  "Mobile app share-sheet saving",
  "Unlimited manual collections",
  "MCP server access (coming soon)",
] as const;

// Deduplicates post-checkout reconciliation across React 19 Strict Mode double-mounts
// so the unmount of mount #1 never aborts the sync or leaves `syncing` stuck true.
const inFlightCheckoutSyncs = new Map<string, Promise<BillingStatusResponse>>();

// Polar can occasionally take 1–3s after redirect to finish provisioning `active_subscriptions`.
const CHECKOUT_SYNC_RETRY_DELAYS_MS = [1500, 2500] as const;

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function isPolarProActive(status: BillingStatusResponse): boolean {
  return status.is_pro && status.subscription?.provider === "polar";
}

function getOrStartCheckoutSync(syncKey: string): Promise<BillingStatusResponse> {
  const existing = inFlightCheckoutSyncs.get(syncKey);
  if (existing) return existing;

  const promise = (async () => {
    let latest = await syncBillingStatus({ provider: "polar" });
    if (isPolarProActive(latest)) {
      return latest;
    }

    for (const delay of CHECKOUT_SYNC_RETRY_DELAYS_MS) {
      await delayMs(delay);
      try {
        latest = await syncBillingStatus({ provider: "polar" });
        if (isPolarProActive(latest)) {
          return latest;
        }
      } catch (caught: unknown) {
        // Re-throw session expiry so auth redirect is never masked, but preserve
        // the last valid response on transient retry failures.
        if (caught instanceof BillingApiError && caught.status === 401) {
          throw caught;
        }
      }
    }

    return latest;
  })().finally(() => {
    inFlightCheckoutSyncs.delete(syncKey);
  });

  inFlightCheckoutSyncs.set(syncKey, promise);
  return promise;
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(
    parsed,
  );
}

function formatMonthlyPrice(cents: number, currency: string): string {
  const amount = cents / 100;
  const isWhole = cents % 100 === 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: isWhole ? 0 : 2,
    }).format(amount);
  } catch {
    return `$${isWhole ? amount.toFixed(0) : amount.toFixed(2)}`;
  }
}

function formatPlatformName(platform: string | null | undefined): string {
  if (platform === "ios") return "Apple App Store";
  if (platform === "android") return "Google Play";
  if (platform === "early_adopter") return "Founding Member grant";
  return "web billing";
}

function getStatusBadge(
  status: BillingStatusResponse,
): { label: string; className?: string; variant: "outline" | "destructive" } {
  const sub = status.subscription;
  if (!sub) {
    return status.is_pro
      ? { label: "Active", className: "import-ready-badge", variant: "outline" }
      : { label: "Free plan", variant: "outline" };
  }

  if (sub.status === "past_due") {
    return { label: "Past due", variant: "destructive" };
  }
  if (sub.status === "canceled") {
    return { label: "Canceled", className: "import-ext-badge", variant: "outline" };
  }
  if (sub.status === "expired") {
    return { label: "Expired", className: "import-ext-badge", variant: "outline" };
  }
  if (sub.cancel_at_period_end) {
    return {
      label: "Cancels at period end",
      className: "import-warning-badge",
      variant: "outline",
    };
  }
  if (sub.status === "trialing") {
    return { label: "Trialing", className: "import-ready-badge", variant: "outline" };
  }
  return { label: "Active", className: "import-ready-badge", variant: "outline" };
}

function isManagedOnMobileStore(
  subscription: BillingSubscriptionSummary | null,
): "ios" | "android" | null {
  if (!subscription) return null;
  if (
    subscription.management_platform === "ios" ||
    subscription.provider === "apple"
  ) {
    return "ios";
  }
  if (
    subscription.management_platform === "android" ||
    subscription.provider === "google"
  ) {
    return "android";
  }
  return null;
}

function clampPercent(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </svg>
  );
}

/**
 * Subscription, usage, and plan comparison view rendered at `/settings/billing`.
 * Coordinates Polar hosted checkout, Customer Portal redirects, post-checkout sync,
 * Founding Member discount notices, and cross-platform App Store / Google Play guards.
 */
export function BillingSettingsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useSettingsUser();
  const checkoutParam = searchParams.get("checkout");
  const checkoutIdParam = searchParams.get("checkout_id");
  const checkoutKey =
    checkoutParam === "success" || checkoutIdParam
      ? (checkoutIdParam ?? checkoutParam ?? "success")
      : null;

  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [startingCheckout, setStartingCheckout] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const completedCheckoutKeyRef = useRef<string | null>(null);
  const loadedUserIdRef = useRef<number | null>(null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(), []);
  const { status: sharedBilling } = useBillingStatus(user.id);

  // Reflect background visibility-change revalidations without disturbing an active sync.
  useEffect(() => {
    if (sharedBilling && !syncing && loadedUserIdRef.current === user.id) {
      setBilling(sharedBilling);
    }
  }, [sharedBilling, syncing, user.id]);

  const loadBilling = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getBillingStatus(signal);
      if (signal?.aborted) return;
      loadedUserIdRef.current = user.id;
      setBilling(data);
      publishBillingStatus(data, user.id);
    } catch (caught: unknown) {
      if (signal?.aborted) return;
      setLoadError(
        caught instanceof Error
          ? caught.message
          : "Could not load billing status.",
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [user.id]);

  useEffect(() => {
    let cancelled = false;

    if (checkoutKey && completedCheckoutKeyRef.current !== checkoutKey) {
      setLoading(true);
      setSyncing(true);
      setLoadError(null);
      setActionError(null);

      const syncKey = `${user.id}:${checkoutKey}`;
      getOrStartCheckoutSync(syncKey)
        .then((data) => {
          if (cancelled) return;
          completedCheckoutKeyRef.current = checkoutKey;
          loadedUserIdRef.current = user.id;
          setBilling(data);
          publishBillingStatus(data, user.id);
          setNotice(
            isPolarProActive(data)
              ? "Welcome to Saves Central Pro — your subscription is active and your limits have been updated."
              : "Finalizing your subscription with Polar — click Refresh status in a moment if Pro hasn't appeared yet.",
          );
          setSyncing(false);
          setLoading(false);
          router.replace("/settings/billing", { scroll: false });
        })
        .catch(async (caught: unknown) => {
          if (cancelled) return;
          completedCheckoutKeyRef.current = checkoutKey;
          setActionError(
            caught instanceof Error
              ? caught.message
              : "Checkout finished, but we couldn't sync your status automatically. Click Refresh status to retry.",
          );
          setSyncing(false);
          router.replace("/settings/billing", { scroll: false });
          await loadBilling();
        });

      return () => {
        cancelled = true;
      };
    }

    // After `router.replace("/settings/billing")` clears the checkout query params,
    // keep the freshly synced billing state without flashing a loading state.
    if (loadedUserIdRef.current === user.id) {
      setSyncing(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setSyncing(false);
    void loadBilling(controller.signal);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [checkoutKey, loadBilling, router, user.id]);

  const handleStartCheckout = async () => {
    if (startingCheckout || openingPortal || syncing) return;

    setStartingCheckout(true);
    setActionError(null);
    setNotice(null);

    try {
      const origin = window.location.origin;
      // Keep `{CHECKOUT_ID}` unencoded so Polar replaces the placeholder dynamically on redirect.
      const successUrl = `${origin}/settings/billing?checkout=success&checkout_id={CHECKOUT_ID}`;
      const returnUrl = `${origin}/settings/billing`;
      const session = await createBillingCheckout({
        success_url: successUrl,
        return_url: returnUrl,
      });
      window.location.assign(session.checkout_url);
    } catch (caught: unknown) {
      setStartingCheckout(false);
      if (caught instanceof BillingApiError && caught.status === 409) {
        if (caught.code === "managed_on_other_platform") {
          setActionError(
            `Your subscription is already managed via ${formatPlatformName(caught.managementPlatform)}. Manage it from your device settings to avoid duplicate billing.`,
          );
          return;
        }
        if (caught.code === "already_subscribed") {
          setActionError(
            caught.message ||
              "You already have an active Pro subscription. Refresh status or use Manage Billing & Invoices.",
          );
          return;
        }
      }
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not start checkout. Please try again.",
      );
    }
  };

  const handleOpenPortal = async () => {
    if (openingPortal || startingCheckout || syncing) return;

    setOpeningPortal(true);
    setActionError(null);
    setNotice(null);

    try {
      const portal = await createBillingPortalSession();
      window.location.assign(portal.portal_url);
    } catch (caught: unknown) {
      setOpeningPortal(false);
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not open the Polar billing portal.",
      );
    }
  };

  const handleRefreshStatus = async () => {
    if (syncing || startingCheckout || openingPortal) return;

    setSyncing(true);
    setActionError(null);
    setNotice(null);

    try {
      const refreshed = await syncBillingStatus();
      setBilling(refreshed);
      publishBillingStatus(refreshed, user.id);
      setNotice("Billing status is up to date.");
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not refresh billing status.",
      );
    } finally {
      setSyncing(false);
    }
  };

  const busy = syncing || startingCheckout || openingPortal;
  const subscription = billing?.subscription ?? null;
  const mobileStore = isManagedOnMobileStore(subscription);
  const isEarlyAdopter = subscription?.provider === "early_adopter";
  const isPolarManaged = subscription?.provider === "polar";
  const isPastDue = subscription?.status === "past_due";
  const isCancelingAtPeriodEnd = Boolean(
    subscription &&
      subscription.cancel_at_period_end &&
      !isEarlyAdopter &&
      subscription.status !== "canceled" &&
      subscription.status !== "expired",
  );
  const monthlyPrice = billing
    ? formatMonthlyPrice(billing.price_monthly_cents, billing.currency)
    : "$9";

  const periodEndLabel = formatDate(subscription?.current_period_end);
  const discountEndLabel = formatDate(
    subscription?.discount_ends_at ?? subscription?.current_period_end,
  );
  const aiResetLabel = formatDate(billing?.entitlements.ai_search_resets_at);
  const statusBadge = billing ? getStatusBadge(billing) : null;

  const canCheckoutOnWeb = Boolean(
    billing &&
      !billing.is_pro &&
      !mobileStore &&
      billing.providers.web_checkout_enabled,
  );

  // Only users with an existing Polar subscription have a Polar customer portal record;
  // Founding Members without a Polar subscription set up renewal via Polar checkout instead.
  const canOpenPolarPortal = Boolean(
    billing && billing.providers.web_portal_enabled && isPolarManaged,
  );

  const aiUsed = billing?.entitlements.ai_search_used ?? 0;
  const aiLimit = billing?.entitlements.ai_search_limit ?? 10;
  const aiRemaining = billing?.entitlements.ai_search_remaining ?? 0;
  const aiPercent = clampPercent(aiUsed, aiLimit);

  const manualCollectionsUsed =
    billing?.entitlements.manual_collections_used ?? 0;
  const manualCollectionsLimit =
    billing?.entitlements.manual_collections_limit ?? null;
  const manualCollectionsPercent =
    manualCollectionsLimit !== null
      ? clampPercent(manualCollectionsUsed, manualCollectionsLimit)
      : 0;

  return (
    <div className="settings-workbench billing-workbench">
      {notice && (
        <div
          className="import-notice billing-status-banner"
          role="status"
          aria-live="polite"
        >
          <span>{notice}</span>
          <button
            type="button"
            className="billing-status-dismiss"
            onClick={() => setNotice(null)}
            aria-label="Dismiss billing status message"
          >
            ×
          </button>
        </div>
      )}
      {actionError && (
        <p className="import-error" role="alert">
          {actionError}
        </p>
      )}
      {loadError && !billing && (
        <div className="settings-card">
          <p className="import-error" role="alert">
            {loadError}
          </p>
          <div className="billing-actions-row">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadBilling()}
            >
              Try again
            </Button>
          </div>
        </div>
      )}

      {loading && !billing ? (
        <section className="settings-section" aria-label="Loading billing status">
          <div className="settings-card">
            <div className="x-import-loading" role="status" aria-live="polite">
              <Loader
                variant="dots"
                size={18}
                speed={1}
                label="Loading billing details…"
              />
              <span>
                {syncing
                  ? "Syncing your subscription with Polar…"
                  : "Loading your plan and usage…"}
              </span>
            </div>
          </div>
        </section>
      ) : billing ? (
        <>
          {isPastDue && (
            <section
              className="billing-callout billing-callout-danger"
              role="alert"
              aria-labelledby="billing-past-due-heading"
            >
              <div className="billing-callout-head">
                <Badge variant="destructive">Payment past due</Badge>
                <strong id="billing-past-due-heading">
                  Action needed: renewal payment failed
                </strong>
              </div>
              <p className="billing-callout-copy">
                {mobileStore === "ios"
                  ? "Your recent Saves Central Pro renewal payment through Apple didn't go through. Update your payment method in your Apple device settings (Settings → Apple Account → Payment & Shipping) to keep Pro access uninterrupted."
                  : mobileStore === "android"
                    ? "Your recent Saves Central Pro renewal payment through Google Play didn't go through. Update your payment method in the Google Play Store (Payments & subscriptions → Payment methods) to keep Pro access uninterrupted."
                    : periodEndLabel && billing.is_pro
                      ? `Your recent Saves Central Pro renewal payment didn't go through. Update your payment method before ${periodEndLabel} to keep Pro access uninterrupted.`
                      : "Your recent Saves Central Pro renewal payment didn't go through. Update your payment method in Polar to restore uninterrupted Pro access."}
              </p>
              {canOpenPolarPortal && (
                <div className="billing-actions-row">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleOpenPortal()}
                    className="import-primary-button"
                  >
                    {openingPortal
                      ? "Opening Polar portal…"
                      : "Update payment method"}
                  </Button>
                </div>
              )}
            </section>
          )}

          {isCancelingAtPeriodEnd && (
            <section
              className="billing-callout billing-callout-warning"
              aria-labelledby="billing-canceling-heading"
            >
              <div className="billing-callout-head">
                <Badge variant="outline" className="import-warning-badge">
                  Cancels soon
                </Badge>
                <strong id="billing-canceling-heading">
                  {periodEndLabel
                    ? `Your Pro subscription ends on ${periodEndLabel}`
                    : "Your Pro subscription is set to cancel"}
                </strong>
              </div>
              <p className="billing-callout-copy">
                {mobileStore === "ios"
                  ? periodEndLabel
                    ? `You'll keep full Saves Central Pro access until ${periodEndLabel}. To resume your plan, renew in your Apple device settings (Settings → Apple Account → Subscriptions).`
                    : "Your Apple App Store subscription is set to cancel at the end of the billing period. Renew it in your Apple device settings to keep Pro access."
                  : mobileStore === "android"
                    ? periodEndLabel
                      ? `You'll keep full Saves Central Pro access until ${periodEndLabel}. To resume your plan, resubscribe in the Google Play Store under Payments & subscriptions.`
                      : "Your Google Play subscription is set to cancel at the end of the billing period. Renew it in Google Play under Payments & subscriptions to keep Pro access."
                    : periodEndLabel
                      ? `You'll keep full Saves Central Pro access until ${periodEndLabel}. Resume your subscription anytime before then to continue without interruption.`
                      : "Your subscription is set to cancel at the end of your current billing period. Resume anytime in Polar to keep Pro access."}
              </p>
              {canOpenPolarPortal && (
                <div className="billing-actions-row">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleOpenPortal()}
                  >
                    {openingPortal
                      ? "Opening Polar portal…"
                      : "Resume subscription"}
                  </Button>
                </div>
              )}
            </section>
          )}

          {isEarlyAdopter && (
            <section
              className="billing-callout billing-callout-founding"
              aria-labelledby="billing-founding-heading"
            >
              <div className="billing-callout-head">
                <ProBadge size="md" earlyAdopter label="FOUNDING PRO" />
                <strong id="billing-founding-heading">
                  {subscription.discount_percent ?? 100}% off Pro
                  {discountEndLabel ? ` until ${discountEndLabel}` : " for 1 year"}
                </strong>
              </div>
              <p className="billing-callout-copy">
                Thank you for joining Saves Central early. You have full Pro
                access at no charge
                {discountEndLabel ? ` through ${discountEndLabel}` : ""}. You
                can set up your Polar renewal anytime with your Founding Member
                discount applied automatically before your free year ends.
              </p>
              {billing.providers.web_checkout_enabled && (
                <div className="billing-actions-row">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleStartCheckout()}
                  >
                    {startingCheckout
                      ? "Redirecting to Polar…"
                      : "Set up Polar renewal"}
                  </Button>
                </div>
              )}
            </section>
          )}

          {mobileStore && (
            <section
              className="billing-callout billing-callout-mobile"
              aria-labelledby="billing-mobile-store-heading"
            >
              <div className="billing-callout-head">
                <Badge variant="outline" className="import-warning-badge">
                  {mobileStore === "ios"
                    ? "Apple App Store"
                    : "Google Play"}
                </Badge>
                <strong id="billing-mobile-store-heading">
                  Managed via{" "}
                  {mobileStore === "ios" ? "Apple App Store" : "Google Play"}
                </strong>
              </div>
              <p className="billing-callout-copy">
                {mobileStore === "ios"
                  ? "Your Saves Central Pro subscription is billed through Apple. Manage, renew, or cancel your subscription in your Apple device settings (Settings → Apple Account → Subscriptions). Web checkout is disabled to prevent duplicate billing."
                  : "Your Saves Central Pro subscription is billed through Google Play. Manage, renew, or cancel your subscription in the Google Play Store under Payments & subscriptions. Web checkout is disabled to prevent duplicate billing."}
              </p>
            </section>
          )}

          <section
            className="settings-section"
            aria-labelledby="billing-current-plan-heading"
          >
            <div className="settings-section-header">
              <h2
                id="billing-current-plan-heading"
                className="settings-section-title"
              >
                Current plan
              </h2>
              <span className="settings-section-hint">
                {billing.is_pro
                  ? subscription?.provider === "polar"
                    ? "Billed via Polar"
                    : subscription?.provider === "early_adopter"
                      ? "Founding Member access"
                      : mobileStore === "ios"
                        ? "Billed via Apple App Store"
                        : mobileStore === "android"
                          ? "Billed via Google Play"
                          : "Pro access"
                  : "No active subscription"}
              </span>
            </div>

            <div className="settings-card billing-hero-card">
              <div className="billing-hero-top">
                <div className="billing-hero-plan">
                  <div className="billing-hero-title-row">
                    <strong className="billing-hero-plan-name">
                      {billing.is_pro ? "Saves Central Pro" : "Free"}
                    </strong>
                    {billing.is_pro ? (
                      <ProBadge size="md" earlyAdopter={isEarlyAdopter} />
                    ) : null}
                    {statusBadge && (
                      <Badge
                        variant={statusBadge.variant}
                        className={statusBadge.className}
                      >
                        {statusBadge.label}
                      </Badge>
                    )}
                  </div>
                  <p className="billing-hero-price">
                    {billing.is_pro ? (
                      <>
                        <span>{monthlyPrice}</span>
                        <span className="billing-hero-price-unit">/month</span>
                        {isEarlyAdopter && (
                          <span className="billing-hero-price-note">
                            {" "}
                            ({subscription.discount_percent ?? 100}% off active)
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span>{formatMonthlyPrice(0, billing.currency)}</span>
                        <span className="billing-hero-price-unit">/month</span>
                      </>
                    )}
                  </p>
                </div>

                {periodEndLabel && billing.is_pro && (
                  <div className="billing-hero-date">
                    <span className="billing-hero-date-label">
                      {isEarlyAdopter
                        ? "Discount ends"
                        : subscription?.cancel_at_period_end
                          ? "Access ends"
                          : "Next renewal"}
                    </span>
                    <strong className="billing-hero-date-value">
                      {isEarlyAdopter
                        ? (discountEndLabel ?? periodEndLabel)
                        : periodEndLabel}
                    </strong>
                  </div>
                )}
              </div>

              <p className="billing-hero-description">
                {billing.is_pro
                  ? isPastDue
                    ? mobileStore
                      ? `Your latest renewal payment via ${formatPlatformName(mobileStore)} didn't go through. Update your payment method in your device settings to avoid losing Pro access.`
                      : "Your latest payment didn't go through. Update your payment method in the Polar billing portal to avoid losing Pro access."
                    : subscription?.cancel_at_period_end && periodEndLabel
                      ? `Your subscription is set to cancel on ${periodEndLabel}. You'll keep Pro access until then.`
                      : isEarlyAdopter
                        ? "You have full Saves Central Pro access with 200 monthly AI searches, multiple social accounts (Main + Alt per platform), unlimited manual collections, mobile share-sheet saving, and MCP server access when it launches."
                        : "You have full Saves Central Pro access across web, multiple social accounts (Main + Alt), and mobile share-sheet saving, with MCP server access coming soon."
                  : `Upgrade to Pro (${monthlyPrice}/month) for 200 monthly Gemini AI searches, multiple social accounts (Main + Alt per platform), unlimited manual collections, mobile share-sheet saving, and upcoming MCP server access.`}
              </p>

              <div className="billing-actions-row">
                {!billing.is_pro && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !canCheckoutOnWeb}
                    onClick={() => void handleStartCheckout()}
                    className="import-primary-button"
                  >
                    {startingCheckout
                      ? "Redirecting to checkout…"
                      : mobileStore
                        ? `Managed via ${formatPlatformName(mobileStore)}`
                        : `Upgrade to Pro — ${monthlyPrice}/mo`}
                  </Button>
                )}

                {canOpenPolarPortal && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleOpenPortal()}
                  >
                    {openingPortal
                      ? "Opening billing portal…"
                      : "Manage Billing & Invoices"}
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void handleRefreshStatus()}
                >
                  {syncing ? "Refreshing…" : "Refresh status"}
                </Button>
              </div>

              {!billing.is_pro &&
                !mobileStore &&
                !billing.providers.web_checkout_enabled && (
                  <p className="settings-field-hint">
                    Web checkout is currently unavailable in this environment.
                  </p>
                )}
            </div>
          </section>

          <section
            className="settings-section"
            aria-labelledby="billing-usage-heading"
          >
            <div className="settings-section-header">
              <h2 id="billing-usage-heading" className="settings-section-title">
                Usage &amp; entitlements
              </h2>
              {aiResetLabel && (
                <span className="settings-section-hint">
                  AI quota resets {aiResetLabel}
                </span>
              )}
            </div>

            <div className="settings-card billing-usage-card">
              <div className="billing-meter">
                <div className="billing-meter-head">
                  <strong>Gemini AI Search</strong>
                  <span className="billing-meter-numbers">
                    {countFormatter.format(aiUsed)} /{" "}
                    {countFormatter.format(aiLimit)} used
                    <span className="billing-meter-sub">
                      {" "}
                      ({countFormatter.format(aiRemaining)} left)
                    </span>
                  </span>
                </div>
                <Progress
                  value={aiPercent}
                  aria-label="Gemini AI Search monthly usage"
                  className="billing-progress"
                />
                <p className="settings-field-hint">
                  {aiResetLabel
                    ? `Resets monthly on ${aiResetLabel}.`
                    : "Resets at the start of each billing month."}
                </p>
              </div>

              <div className="billing-meter billing-meter-divider">
                <div className="billing-meter-head">
                  <strong>Manual collections</strong>
                  <span className="billing-meter-numbers">
                    {manualCollectionsLimit !== null ? (
                      <>
                        {countFormatter.format(manualCollectionsUsed)} /{" "}
                        {countFormatter.format(manualCollectionsLimit)} used
                      </>
                    ) : (
                      <>
                        {countFormatter.format(manualCollectionsUsed)} created
                        <Badge
                          variant="outline"
                          className="import-ready-badge billing-inline-badge"
                        >
                          Unlimited
                        </Badge>
                      </>
                    )}
                  </span>
                </div>
                {manualCollectionsLimit !== null ? (
                  <>
                    <Progress
                      value={manualCollectionsPercent}
                      aria-label="Manual collections usage"
                      className="billing-progress"
                    />
                    <p className="settings-field-hint">
                      Free includes up to{" "}
                      {countFormatter.format(manualCollectionsLimit)} custom
                      collections. Imported collections and playlists never
                      count toward this limit.
                    </p>
                  </>
                ) : (
                  <p className="settings-field-hint">
                    Create as many custom collections as you need across every
                    platform.
                  </p>
                )}
              </div>

              <div className="billing-entitlement-pills">
                <div className="billing-entitlement-row">
                  <span>X OAuth bookmark sync</span>
                  <Badge
                    variant="outline"
                    className={
                      billing.entitlements.x_oauth_enabled
                        ? "import-ready-badge"
                        : "import-ext-badge"
                    }
                  >
                    {billing.entitlements.x_oauth_enabled
                      ? "Included"
                      : "Unavailable"}
                  </Badge>
                </div>
                <div className="billing-entitlement-row">
                  <span>Pinterest OAuth sync</span>
                  <Badge variant="outline" className="import-ext-badge">
                    Coming soon
                  </Badge>
                </div>
                <div className="billing-entitlement-row">
                  <span>Multiple social accounts (Main + Alt)</span>
                  <Badge
                    variant="outline"
                    className={
                      billing.entitlements.multi_account_enabled
                        ? "import-ready-badge"
                        : "import-ext-badge"
                    }
                  >
                    {billing.entitlements.multi_account_enabled
                      ? "Included"
                      : "Pro"}
                  </Badge>
                </div>
                <div className="billing-entitlement-row">
                  <span>Mobile share-sheet saving</span>
                  <Badge
                    variant="outline"
                    className={
                      billing.entitlements.mobile_share_enabled
                        ? "import-ready-badge"
                        : "import-ext-badge"
                    }
                  >
                    {billing.entitlements.mobile_share_enabled
                      ? "Included"
                      : "Pro"}
                  </Badge>
                </div>
                <div className="billing-entitlement-row">
                  <span>MCP server access</span>
                  <Badge variant="outline" className="import-ext-badge">
                    {billing.entitlements.mcp_enabled
                      ? "Coming soon"
                      : "Pro · Coming soon"}
                  </Badge>
                </div>
              </div>
            </div>
          </section>

          <section
            className="settings-section"
            aria-labelledby="billing-compare-heading"
          >
            <div className="settings-section-header">
              <h2
                id="billing-compare-heading"
                className="settings-section-title"
              >
                Compare plans
              </h2>
              <span className="settings-section-hint">
                Simple monthly pricing, cancel anytime
              </span>
            </div>

            <div className="billing-plans-grid">
              <div
                className={`billing-plan-card${!billing.is_pro ? " is-current" : ""}`}
              >
                <div className="billing-plan-head">
                  <div>
                    <h3 className="billing-plan-name">Free</h3>
                    <p className="billing-plan-price">
                      <strong>{formatMonthlyPrice(0, billing.currency)}</strong>
                      <span>/mo</span>
                    </p>
                  </div>
                  {!billing.is_pro && (
                    <Badge variant="outline">Current plan</Badge>
                  )}
                </div>
                <ul className="billing-feature-list">
                  {FREE_FEATURES.map((feature) => (
                    <li key={feature}>
                      <span
                        className="billing-feature-check"
                        aria-hidden="true"
                      >
                        <CheckIcon />
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div
                className={`billing-plan-card is-pro${billing.is_pro ? " is-current" : ""}`}
              >
                <div className="billing-plan-head">
                  <div>
                    <div className="billing-plan-title-row">
                      <h3 className="billing-plan-name">Pro</h3>
                      <ProBadge size="sm" />
                    </div>
                    <p className="billing-plan-price">
                      <strong>{monthlyPrice}</strong>
                      <span>/mo</span>
                    </p>
                  </div>
                  <Badge variant="outline" className="import-ready-badge">
                    {billing.is_pro ? "Current plan" : "Recommended"}
                  </Badge>
                </div>
                <ul className="billing-feature-list">
                  {PRO_FEATURES.map((feature) => (
                    <li key={feature}>
                      <span
                        className="billing-feature-check"
                        aria-hidden="true"
                      >
                        <CheckIcon />
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                {!billing.is_pro && (
                  <div className="billing-plan-cta">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy || !canCheckoutOnWeb}
                      onClick={() => void handleStartCheckout()}
                      className="import-primary-button billing-plan-cta-button"
                    >
                      {startingCheckout
                        ? "Redirecting to checkout…"
                        : mobileStore
                          ? `Managed via ${formatPlatformName(mobileStore)}`
                          : `Upgrade to Pro — ${monthlyPrice}/mo`}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
