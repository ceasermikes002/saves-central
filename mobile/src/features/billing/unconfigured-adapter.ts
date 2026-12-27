import { openNativeStoreSubscriptionSettings } from "./store-management";
import type {
  MobileBillingAdapter,
  MobileBillingPackage,
  MobilePurchaseResult,
  MobileRestoreResult,
} from "./types";

/**
 * Safe no-op fallback adapter for offline preview mode or unsupported runtimes.
 * Never crashes on initialization and still routes native Manage Subscription
 * taps to the official App Store / Google Play subscriptions page.
 */
export class UnconfiguredMobileBillingAdapter implements MobileBillingAdapter {
  readonly providerName = "unconfigured" as const;

  constructor(private readonly reason: string) {}

  async configure(_userId: string): Promise<boolean> {
    return false;
  }

  async logOut(): Promise<void> {
    // Nothing to clear for unconfigured adapter.
  }

  isConfigured(): boolean {
    return false;
  }

  getUnavailableReason(): string | null {
    return this.reason;
  }

  async getAvailablePackages(): Promise<MobileBillingPackage[]> {
    return [];
  }

  async purchasePro(): Promise<MobilePurchaseResult> {
    throw new Error(this.reason);
  }

  async restorePurchases(): Promise<MobileRestoreResult> {
    throw new Error(this.reason);
  }

  onCustomerInfoUpdated(): () => void {
    return () => {};
  }

  async openSubscriptionManagement(): Promise<void> {
    await openNativeStoreSubscriptionSettings();
  }
}
