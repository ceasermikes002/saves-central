/**
 * Platform-agnostic mobile In-App Purchase adapter contract.
 *
 * Isolates UI screens and `BillingProvider` from RevenueCat's native SDK so the
 * app runs safely in Expo Go, preview mode, iOS Simulator, and native StoreKit /
 * Play Billing builds without conditional native imports leaking across features.
 */

export interface MobileBillingPackage {
  identifier: string;
  packageType: string;
  productIdentifier: string;
  title: string;
  description: string;
  priceString: string;
  price: number;
  currencyCode: string;
  periodLabel: string;
  /** Opaque SDK package reference passed back into `purchasePro`. */
  rawPackage?: unknown;
}

export interface MobilePurchaseResult {
  purchased: boolean;
  cancelled: boolean;
  hasProEntitlement: boolean;
}

export interface MobileRestoreResult {
  restored: boolean;
  hasProEntitlement: boolean;
}

export interface MobileBillingAdapter {
  readonly providerName: "revenuecat" | "unconfigured";
  configure(userId: string): Promise<boolean>;
  logOut(): Promise<void>;
  isConfigured(): boolean;
  getUnavailableReason(): string | null;
  getAvailablePackages(): Promise<MobileBillingPackage[]>;
  purchasePro(pkg?: MobileBillingPackage): Promise<MobilePurchaseResult>;
  restorePurchases(): Promise<MobileRestoreResult>;
  onCustomerInfoUpdated(
    listener: (hasProEntitlement: boolean) => void,
  ): () => void;
  openSubscriptionManagement(): Promise<void>;
}
