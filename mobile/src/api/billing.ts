import type { BillingStatus, BillingSyncProvider } from "@saves-central/core";
import { savesCentralApi } from "./client";

/** Fetches the signed-in user's current plan, subscription, and usage limits. */
export async function fetchBillingStatus(
  signal?: AbortSignal,
): Promise<BillingStatus> {
  return savesCentralApi.billing.getStatus(signal);
}

/**
 * Triggers an immediate server-side entitlement refresh from Polar or RevenueCat
 * so local PostgreSQL state reflects a purchase or restore without webhook lag.
 */
export async function syncBillingStatus(
  provider?: BillingSyncProvider,
): Promise<BillingStatus> {
  return savesCentralApi.billing.sync(provider);
}
