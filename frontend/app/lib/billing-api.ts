import { buildLoginRedirectPath } from "./auth-redirect";
import {
  ApiRequestError,
  clearApiResponseCache,
  isRecord,
  parseApiErrorDetails,
} from "./saved-library-api";

export type BillingPlan = "free" | "pro";
export type BillingProvider = "polar" | "apple" | "google" | "early_adopter";
export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "expired";
export type ManagementPlatform = "web" | "ios" | "android" | "early_adopter";

export interface BillingSubscriptionSummary {
  id: string;
  provider: BillingProvider;
  status: SubscriptionStatus;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  discount_percent: number | null;
  discount_ends_at: string | null;
  managed_externally: boolean;
  management_platform: ManagementPlatform;
}

export interface BillingEntitlements {
  ai_search_limit: number;
  ai_search_used: number;
  ai_search_remaining: number;
  ai_search_resets_at: string;
  manual_collections_limit: number | null;
  manual_collections_used: number;
  mobile_share_enabled: boolean;
  mcp_enabled: boolean;
  x_oauth_enabled: boolean;
  multi_account_enabled: boolean;
}

export interface BillingProviderAvailability {
  web_checkout_enabled: boolean;
  web_portal_enabled: boolean;
  mobile_iap_enabled: boolean;
}

export interface BillingStatusResponse {
  plan: BillingPlan;
  is_pro: boolean;
  price_monthly_cents: number;
  currency: string;
  subscription: BillingSubscriptionSummary | null;
  entitlements: BillingEntitlements;
  providers: BillingProviderAvailability;
}

export interface BillingCheckoutRequest {
  success_url?: string;
  return_url?: string;
}

export interface BillingCheckoutResponse {
  checkout_id: string;
  checkout_url: string;
  provider: "polar";
}

export interface BillingPortalResponse {
  portal_url: string;
  provider: "polar";
}

export interface BillingSyncRequest {
  provider?: "polar" | "revenuecat";
}

/**
 * Structured error thrown by billing API calls, preserving HTTP status, backend error
 * codes (e.g. `managed_on_other_platform`, `already_subscribed`), gated feature keys,
 * and cross-platform management identifiers.
 */
export class BillingApiError extends ApiRequestError {
  constructor(
    message: string,
    status: number,
    details?: {
      code?: string | null;
      feature?: string | null;
      managementPlatform?: string | null;
    },
  ) {
    super(message, status, details);
    this.name = "BillingApiError";
  }
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function nonNegativeNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parsePlan(value: unknown): BillingPlan {
  if (value === "free" || value === "pro") {
    return value;
  }
  throw new Error("The billing response contained an unrecognized plan.");
}

function parseProvider(value: unknown): BillingProvider {
  if (
    value === "polar" ||
    value === "apple" ||
    value === "google" ||
    value === "early_adopter"
  ) {
    return value;
  }
  throw new Error("The billing response contained an unrecognized provider.");
}

function parseSubscriptionStatus(value: unknown): SubscriptionStatus {
  if (
    value === "active" ||
    value === "trialing" ||
    value === "past_due" ||
    value === "canceled" ||
    value === "expired"
  ) {
    return value;
  }
  throw new Error(
    "The billing response contained an unrecognized subscription status.",
  );
}

function parseManagementPlatform(value: unknown): ManagementPlatform {
  if (
    value === "web" ||
    value === "ios" ||
    value === "android" ||
    value === "early_adopter"
  ) {
    return value;
  }
  return "web";
}

function parseSubscription(value: unknown): BillingSubscriptionSummary | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value.id !== "string") {
    throw new Error("The billing subscription payload was invalid.");
  }
  return {
    id: value.id,
    provider: parseProvider(value.provider),
    status: parseSubscriptionStatus(value.status),
    current_period_start: nullableString(value.current_period_start),
    current_period_end: nullableString(value.current_period_end),
    cancel_at_period_end: value.cancel_at_period_end === true,
    discount_percent: nullableNumber(value.discount_percent),
    discount_ends_at: nullableString(value.discount_ends_at),
    managed_externally: value.managed_externally === true,
    management_platform: parseManagementPlatform(value.management_platform),
  };
}

function parseEntitlements(value: unknown): BillingEntitlements {
  if (!isRecord(value)) {
    throw new Error("The billing entitlements payload was invalid.");
  }
  const aiLimit = nonNegativeNumber(value.ai_search_limit, 0);
  const aiUsed = nonNegativeNumber(value.ai_search_used, 0);
  const aiRemaining =
    typeof value.ai_search_remaining === "number" &&
    Number.isFinite(value.ai_search_remaining)
      ? Math.max(0, value.ai_search_remaining)
      : Math.max(0, aiLimit - aiUsed);

  return {
    ai_search_limit: aiLimit,
    ai_search_used: aiUsed,
    ai_search_remaining: aiRemaining,
    ai_search_resets_at:
      typeof value.ai_search_resets_at === "string"
        ? value.ai_search_resets_at
        : "",
    manual_collections_limit: nullableNumber(value.manual_collections_limit),
    manual_collections_used: nonNegativeNumber(value.manual_collections_used, 0),
    mobile_share_enabled: value.mobile_share_enabled === true,
    mcp_enabled: value.mcp_enabled === true,
    x_oauth_enabled: value.x_oauth_enabled === true,
    multi_account_enabled: value.multi_account_enabled === true,
  };
}

function parseProviders(value: unknown): BillingProviderAvailability {
  if (!isRecord(value)) {
    return {
      web_checkout_enabled: false,
      web_portal_enabled: false,
      mobile_iap_enabled: false,
    };
  }
  return {
    web_checkout_enabled: value.web_checkout_enabled === true,
    web_portal_enabled: value.web_portal_enabled === true,
    mobile_iap_enabled: value.mobile_iap_enabled === true,
  };
}

function parseBillingStatus(value: unknown): BillingStatusResponse {
  if (!isRecord(value)) {
    throw new Error("The billing status response was invalid.");
  }
  return {
    plan: parsePlan(value.plan),
    is_pro: value.is_pro === true,
    price_monthly_cents: nonNegativeNumber(value.price_monthly_cents, 900),
    currency:
      typeof value.currency === "string" && value.currency.trim()
        ? value.currency.trim().toUpperCase()
        : "USD",
    subscription: parseSubscription(value.subscription),
    entitlements: parseEntitlements(value.entitlements),
    providers: parseProviders(value.providers),
  };
}

/** Validates that a backend-supplied checkout or customer portal redirect URL uses http(s). */
export function isSafeBillingRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function redirectOnUnauthorized(): never {
  clearApiResponseCache();
  if (typeof window !== "undefined") {
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
  }
  throw new BillingApiError("Your session has expired.", 401);
}

async function throwBillingError(
  response: Response,
  fallback: string,
): Promise<never> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  const serverMessage =
    isRecord(body) && typeof body.error === "string" && body.error.trim()
      ? body.error.trim()
      : `${fallback} (${response.status}).`;

  throw new BillingApiError(
    serverMessage,
    response.status,
    parseApiErrorDetails(body),
  );
}

/** Fetches the signed-in user's current plan, subscription summary, and monthly entitlements. */
export async function getBillingStatus(
  signal?: AbortSignal,
): Promise<BillingStatusResponse> {
  const response = await fetch("/api/v1/billing/status", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    await throwBillingError(response, "Could not load billing status");
  }

  return parseBillingStatus(await response.json());
}

/**
 * Creates a Polar hosted checkout session for upgrading to Pro.
 * May throw `BillingApiError` with status `409` and `code: "managed_on_other_platform"`
 * or `"already_subscribed"` when the user already has an active subscription.
 */
export async function createBillingCheckout(
  input: BillingCheckoutRequest = {},
): Promise<BillingCheckoutResponse> {
  const response = await fetch("/api/v1/billing/checkout", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    cache: "no-store",
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    await throwBillingError(response, "Could not start checkout");
  }

  const data: unknown = await response.json();
  if (
    !isRecord(data) ||
    typeof data.checkout_id !== "string" ||
    typeof data.checkout_url !== "string" ||
    !isSafeBillingRedirectUrl(data.checkout_url)
  ) {
    throw new Error("The checkout session response was invalid.");
  }

  return {
    checkout_id: data.checkout_id,
    checkout_url: data.checkout_url,
    provider: "polar",
  };
}

/** Creates a pre-authenticated Polar Customer Portal session for managing billing and invoices. */
export async function createBillingPortalSession(): Promise<BillingPortalResponse> {
  const response = await fetch("/api/v1/billing/portal", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
    cache: "no-store",
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    await throwBillingError(response, "Could not open billing portal");
  }

  const data: unknown = await response.json();
  if (
    !isRecord(data) ||
    typeof data.portal_url !== "string" ||
    !isSafeBillingRedirectUrl(data.portal_url)
  ) {
    throw new Error("The billing portal response was invalid.");
  }

  return {
    portal_url: data.portal_url,
    provider: "polar",
  };
}

/**
 * Forces a server-side reconciliation with the billing provider (e.g. immediately after
 * returning from Polar hosted checkout) and returns the refreshed billing status.
 */
export async function syncBillingStatus(
  input: BillingSyncRequest = {},
  signal?: AbortSignal,
): Promise<BillingStatusResponse> {
  const response = await fetch("/api/v1/billing/sync", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    cache: "no-store",
    signal,
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    await throwBillingError(response, "Could not refresh billing status");
  }

  return parseBillingStatus(await response.json());
}
