import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Allow Node's native TypeScript runner to resolve extensionless relative
// imports used by `packages/core/src/` (configured for `moduleResolution: "bundler"`).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.ts`);
      if (existsSync(candidate)) {
        return {
          url: pathToFileURL(candidate).href,
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { ApiError, getBillingErrorInfo, isBillingError, parseBillingStatus } =
  await import("../src/index.ts");

function baseEntitlements(overrides: Record<string, unknown> = {}) {
  return {
    ai_search_limit: 10,
    ai_search_used: 3,
    ai_search_remaining: 7,
    ai_search_resets_at: "2027-01-01T00:00:00Z",
    manual_collections_limit: 5,
    manual_collections_used: 2,
    mobile_share_enabled: false,
    mcp_enabled: false,
    x_oauth_enabled: true,
    multi_account_enabled: false,
    ...overrides,
  };
}

describe("parseBillingStatus", () => {
  it("parses a free account with null subscription", () => {
    const status = parseBillingStatus({
      plan: "free",
      is_pro: false,
      price_monthly_cents: 900,
      currency: "usd",
      subscription: null,
      entitlements: baseEntitlements(),
      providers: {
        web_checkout_enabled: true,
        web_portal_enabled: true,
        mobile_iap_enabled: true,
      },
    });

    assert.equal(status.plan, "free");
    assert.equal(status.isPro, false);
    assert.equal(status.priceMonthlyCents, 900);
    assert.equal(status.currency, "USD");
    assert.equal(status.subscription, null);
    assert.equal(status.entitlements.manualCollectionsLimit, 5);
    assert.equal(status.entitlements.mobileShareEnabled, false);
    assert.equal(status.entitlements.multiAccountEnabled, false);
    assert.equal(status.providers.mobileIapEnabled, true);
  });

  it("parses active, trialing, past_due, canceled, expired, and early_adopter states", () => {
    const states = [
      { status: "active", provider: "apple", expectedPlatform: "ios" },
      { status: "trialing", provider: "google", expectedPlatform: "android" },
      { status: "past_due", provider: "polar", expectedPlatform: "web" },
      { status: "canceled", provider: "apple", expectedPlatform: "ios" },
      { status: "expired", provider: "google", expectedPlatform: "android" },
      {
        status: "active",
        provider: "early_adopter",
        expectedPlatform: "early_adopter",
      },
    ] as const;

    for (const entry of states) {
      const parsed = parseBillingStatus({
        plan: entry.status === "expired" ? "free" : "pro",
        is_pro: entry.status !== "expired",
        price_monthly_cents: 900,
        currency: "USD",
        subscription: {
          id: `sub_${entry.provider}_${entry.status}`,
          provider: entry.provider,
          status: entry.status,
          current_period_start: "2026-12-01T00:00:00Z",
          current_period_end: "2027-01-01T00:00:00Z",
          cancel_at_period_end: entry.status === "canceled",
          discount_percent: entry.provider === "early_adopter" ? 100 : null,
          discount_ends_at:
            entry.provider === "early_adopter" ? "2027-12-01T00:00:00Z" : null,
          managed_externally: entry.provider !== "early_adopter",
        },
        entitlements: baseEntitlements({
          ai_search_limit: entry.status === "expired" ? 10 : 200,
          manual_collections_limit: entry.status === "expired" ? 5 : null,
          mobile_share_enabled: entry.status !== "expired",
          mcp_enabled: entry.status !== "expired",
          multi_account_enabled: entry.status !== "expired",
        }),
      });

      assert.ok(parsed.subscription);
      assert.equal(parsed.subscription.status, entry.status);
      assert.equal(parsed.subscription.provider, entry.provider);
      assert.equal(
        parsed.subscription.managementPlatform,
        entry.expectedPlatform,
      );
      assert.equal(
        parsed.entitlements.multiAccountEnabled,
        entry.status !== "expired",
      );
      if (entry.provider === "early_adopter") {
        assert.equal(parsed.subscription.discountPercent, 100);
        assert.equal(
          parsed.subscription.discountEndsAt,
          "2027-12-01T00:00:00Z",
        );
      }
    }
  });

  it("handles camelCase fields, nullables, and defensive defaults safely", () => {
    const parsed = parseBillingStatus({
      plan: "free",
      isPro: true,
      priceMonthlyCents: -50,
      currency: "  eur ",
      subscription: {
        id: "   ",
        provider: "unknown_provider",
        status: "weird_status",
      },
      entitlements: {
        aiSearchLimit: 200,
        aiSearchUsed: 15,
        mobileShareEnabled: true,
        mcpEnabled: true,
        multiAccountEnabled: true,
      },
    });

    // Explicit camelCase `isPro: true` must be preserved.
    assert.equal(parsed.isPro, true);
    assert.equal(parsed.priceMonthlyCents, 900);
    assert.equal(parsed.currency, "EUR");
    // Whitespace-only subscription ID drops the malformed subscription object.
    assert.equal(parsed.subscription, null);
    assert.equal(parsed.entitlements.aiSearchRemaining, 185);
    assert.equal(parsed.entitlements.manualCollectionsLimit, null);
    assert.equal(parsed.entitlements.xOauthEnabled, true);
    assert.equal(parsed.entitlements.multiAccountEnabled, true);
    assert.deepEqual(parsed.providers, {
      webCheckoutEnabled: false,
      webPortalEnabled: false,
      mobileIapEnabled: false,
    });
  });

  it("does not accidentally unlock unlimited collections when Free payload omits limit", () => {
    const parsed = parseBillingStatus({
      plan: "free",
      is_pro: false,
      entitlements: {
        ai_search_limit: 10,
        ai_search_used: 0,
      },
    });

    assert.equal(parsed.entitlements.manualCollectionsLimit, 5);
    assert.equal(parsed.entitlements.multiAccountEnabled, false);
  });

  it("rejects out-of-range discountPercent values and normalizes unknown status/provider", () => {
    const parsed = parseBillingStatus({
      plan: "pro",
      is_pro: true,
      subscription: {
        id: "sub_bad_discount",
        provider: "APPLE",
        status: "PAST_DUE",
        discount_percent: 150,
      },
      entitlements: baseEntitlements({ manual_collections_limit: null }),
    });

    assert.ok(parsed.subscription);
    assert.equal(parsed.subscription.provider, "apple");
    assert.equal(parsed.subscription.status, "past_due");
    assert.equal(parsed.subscription.managementPlatform, "ios");
    assert.equal(parsed.subscription.discountPercent, null);
  });

  it("throws on malformed root payload or missing entitlements", () => {
    assert.throws(() => parseBillingStatus(null), /invalid/i);
    assert.throws(() => parseBillingStatus([]), /invalid/i);
    assert.throws(
      () => parseBillingStatus({ plan: "free", is_pro: false }),
      /missing entitlements/i,
    );
  });
});

describe("getBillingErrorInfo", () => {
  it("parses structured ApiError billing codes and infers missing features", () => {
    const aiErr = new ApiError("Quota reached", 402, "ai_search_limit_reached");
    const aiInfo = getBillingErrorInfo(aiErr);
    assert.deepEqual(aiInfo, {
      status: 402,
      code: "ai_search_limit_reached",
      feature: "ai_search",
      message: "Quota reached",
    });
    assert.equal(isBillingError(aiErr), true);

    const colErr = new ApiError(
      "  Limit reached  ",
      402,
      "manual_collection_limit_reached",
    );
    assert.deepEqual(getBillingErrorInfo(colErr), {
      status: 402,
      code: "manual_collection_limit_reached",
      feature: "manual_collections",
      message: "Limit reached",
    });

    const proErr = new ApiError("", 402, "pro_required", "mobile_share");
    assert.deepEqual(getBillingErrorInfo(proErr), {
      status: 402,
      code: "pro_required",
      feature: "mobile_share",
      message: "This feature requires Saves Central Pro.",
    });

    const multiAccountErr = new ApiError(
      "Adding an Alt social media account requires Saves Central Pro.",
      402,
      "pro_required",
      "multi_account",
    );
    assert.deepEqual(getBillingErrorInfo(multiAccountErr), {
      status: 402,
      code: "pro_required",
      feature: "multi_account",
      message: "Adding an Alt social media account requires Saves Central Pro.",
    });
    assert.equal(isBillingError(multiAccountErr), true);
  });

  it("infers billing codes from HTTP 402 even when code is missing or unrecognized", () => {
    assert.deepEqual(
      getBillingErrorInfo({
        status: 402,
        code: "payment_required",
        feature: "ai_search",
        message: "Upgrade needed",
      }),
      {
        status: 402,
        code: "ai_search_limit_reached",
        feature: "ai_search",
        message: "Upgrade needed",
      },
    );

    assert.deepEqual(
      getBillingErrorInfo({
        status: 402,
        feature: "manual_collections",
      }),
      {
        status: 402,
        code: "manual_collection_limit_reached",
        feature: "manual_collections",
        message: "This feature requires Saves Central Pro.",
      },
    );

    assert.deepEqual(
      getBillingErrorInfo({
        status: 402,
        feature: "multi_account",
        message: "Pro required for Alt accounts",
      }),
      {
        status: 402,
        code: "pro_required",
        feature: "multi_account",
        message: "Pro required for Alt accounts",
      },
    );

    assert.deepEqual(getBillingErrorInfo({ status: 402 }), {
      status: 402,
      code: "pro_required",
      feature: null,
      message: "This feature requires Saves Central Pro.",
    });
  });

  it("returns null for non-billing errors and malformed inputs", () => {
    assert.equal(getBillingErrorInfo(null), null);
    assert.equal(getBillingErrorInfo(undefined), null);
    assert.equal(getBillingErrorInfo("pro_required"), null);
    assert.equal(getBillingErrorInfo(new Error("Network error")), null);
    assert.equal(
      getBillingErrorInfo(new ApiError("Forbidden", 403, "forbidden")),
      null,
    );
    assert.equal(isBillingError(new ApiError("Not found", 404)), false);
  });
});
