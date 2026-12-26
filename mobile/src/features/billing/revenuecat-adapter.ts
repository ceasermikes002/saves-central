import { Platform } from "react-native";
import {
  REVENUECAT_ANDROID_API_KEY,
  REVENUECAT_IOS_API_KEY,
  REVENUECAT_PRO_ENTITLEMENT_ID,
} from "@/api/config";
import {
  getRevenueCatLogLevels,
  getRevenueCatSdk,
  isRevenueCatNativeModuleLinked,
  isRunningInExpoGo,
  type RevenueCatCustomerInfo,
  type RevenueCatPackage,
} from "./revenuecat-sdk";
import { openNativeStoreSubscriptionSettings } from "./store-management";
import type {
  MobileBillingAdapter,
  MobileBillingPackage,
  MobilePurchaseResult,
  MobileRestoreResult,
} from "./types";

function resolveApiKeyForPlatform(): string {
  if (Platform.OS === "ios") return REVENUECAT_IOS_API_KEY;
  if (Platform.OS === "android") return REVENUECAT_ANDROID_API_KEY;
  return "";
}

function formatPeriodLabel(pkg: RevenueCatPackage): string {
  const type = pkg.packageType.toUpperCase();
  if (type === "MONTHLY" || pkg.identifier === "$rc_monthly") {
    return "month";
  }
  if (type === "ANNUAL" || pkg.identifier === "$rc_annual") {
    return "year";
  }
  if (type === "WEEKLY" || pkg.identifier === "$rc_weekly") {
    return "week";
  }
  const period = pkg.product.subscriptionPeriod?.toUpperCase() ?? "";
  if (period.includes("Y")) return "year";
  if (period.includes("W")) return "week";
  return "month";
}

function mapPackage(pkg: RevenueCatPackage): MobileBillingPackage {
  return {
    identifier: pkg.identifier,
    packageType: pkg.packageType,
    productIdentifier: pkg.product.identifier,
    title: pkg.product.title || "Saves Central Pro",
    description: pkg.product.description || "",
    priceString: pkg.product.priceString,
    price: pkg.product.price,
    currencyCode: pkg.product.currencyCode || "USD",
    periodLabel: formatPeriodLabel(pkg),
    rawPackage: pkg,
  };
}

function hasProEntitlement(
  info: RevenueCatCustomerInfo,
  entitlementId: string,
): boolean {
  const active = info.entitlements?.active;
  if (!active) return false;
  if (active[entitlementId]?.isActive) return true;
  return Object.values(active).some((entry) => Boolean(entry?.isActive));
}

function isUserCancelledError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { userCancelled?: unknown }).userCancelled === true;
}

/**
 * RevenueCat implementation of `MobileBillingAdapter` backed by Apple StoreKit
 * on iOS and Google Play Billing on Android.
 *
 * Automatically degrades to a non-crashing unavailable state when running in
 * Expo Go, missing platform API keys, or when the native module is not linked.
 */
export class RevenueCatBillingAdapter implements MobileBillingAdapter {
  readonly providerName = "revenuecat" as const;

  private configured = false;
  private configuredUserId: string | null = null;
  private unavailableReason: string | null = null;

  private resolveUnavailability(): string | null {
    if (Platform.OS !== "ios" && Platform.OS !== "android") {
      return "In-app subscriptions are available on iOS and Android.";
    }
    if (isRunningInExpoGo()) {
      return "In-app purchases require an Expo development or store build (not available in Expo Go).";
    }
    const apiKey = resolveApiKeyForPlatform();
    if (!apiKey) {
      return Platform.OS === "ios"
        ? "Apple In-App Purchases are not configured in this build yet."
        : "Google Play Billing is not configured in this build yet.";
    }
    if (!isRevenueCatNativeModuleLinked() || !getRevenueCatSdk()) {
      return "Native in-app purchases are not linked in this build yet.";
    }
    return null;
  }

  async configure(userId: string): Promise<boolean> {
    const trimmedUserId = userId.trim();
    if (!trimmedUserId) {
      return false;
    }

    const reason = this.resolveUnavailability();
    if (reason) {
      this.configured = false;
      this.configuredUserId = null;
      this.unavailableReason = reason;
      return false;
    }

    const sdk = getRevenueCatSdk();
    const apiKey = resolveApiKeyForPlatform();
    if (!sdk || !apiKey) {
      this.configured = false;
      this.unavailableReason = "In-app purchases are unavailable in this build.";
      return false;
    }

    try {
      const levels = getRevenueCatLogLevels();
      await Promise.resolve(sdk.setLogLevel(__DEV__ ? levels.DEBUG : levels.WARN));

      if (!this.configured) {
        sdk.configure({ apiKey, appUserID: trimmedUserId });
        this.configured = true;
        this.configuredUserId = trimmedUserId;
        this.unavailableReason = null;
        return true;
      }

      if (this.configuredUserId !== trimmedUserId) {
        await sdk.logIn(trimmedUserId);
        this.configuredUserId = trimmedUserId;
      }

      this.unavailableReason = null;
      return true;
    } catch (caught) {
      this.configured = false;
      this.configuredUserId = null;
      this.unavailableReason =
        caught instanceof Error
          ? caught.message
          : "Could not initialize in-app purchases.";
      return false;
    }
  }

  async logOut(): Promise<void> {
    if (!this.configured) {
      this.configuredUserId = null;
      return;
    }
    const sdk = getRevenueCatSdk();
    this.configuredUserId = null;
    if (!sdk) return;
    try {
      await sdk.logOut();
    } catch {
      // Ignore logout errors when RevenueCat is already on an anonymous ID.
    }
  }

  isConfigured(): boolean {
    return this.configured && getRevenueCatSdk() !== null;
  }

  getUnavailableReason(): string | null {
    return this.unavailableReason ?? this.resolveUnavailability();
  }

  async getAvailablePackages(): Promise<MobileBillingPackage[]> {
    const sdk = getRevenueCatSdk();
    if (!this.configured || !sdk) return [];

    const offerings = await sdk.getOfferings();
    const current = offerings.current;
    if (!current || !Array.isArray(current.availablePackages)) {
      return [];
    }

    const mapped = current.availablePackages.map(mapPackage);
    // Keep the monthly Pro package first so primary CTA pricing matches $9/mo.
    mapped.sort((a, b) => {
      const aMonthly = a.periodLabel === "month" ? 0 : 1;
      const bMonthly = b.periodLabel === "month" ? 0 : 1;
      return aMonthly - bMonthly;
    });
    return mapped;
  }

  async purchasePro(
    pkg?: MobileBillingPackage,
  ): Promise<MobilePurchaseResult> {
    const sdk = getRevenueCatSdk();
    if (!this.configured || !sdk) {
      throw new Error(
        this.getUnavailableReason() ??
          "In-app purchases are not available in this build.",
      );
    }

    let targetPackage = pkg?.rawPackage as RevenueCatPackage | undefined;
    if (!targetPackage) {
      const available = await this.getAvailablePackages();
      targetPackage = available[0]?.rawPackage as RevenueCatPackage | undefined;
    }

    if (!targetPackage) {
      throw new Error(
        "No active subscription plan is currently available from the store. Please try again shortly.",
      );
    }

    try {
      const { customerInfo } = await sdk.purchasePackage(targetPackage);
      const entitled = hasProEntitlement(
        customerInfo,
        REVENUECAT_PRO_ENTITLEMENT_ID,
      );
      return {
        purchased: true,
        cancelled: false,
        hasProEntitlement: entitled,
      };
    } catch (caught) {
      if (isUserCancelledError(caught)) {
        return {
          purchased: false,
          cancelled: true,
          hasProEntitlement: false,
        };
      }
      throw caught;
    }
  }

  async restorePurchases(): Promise<MobileRestoreResult> {
    const sdk = getRevenueCatSdk();
    if (!this.configured || !sdk) {
      throw new Error(
        this.getUnavailableReason() ??
          "Restore Purchases requires a store-connected iOS or Android build.",
      );
    }

    const customerInfo = await sdk.restorePurchases();
    const entitled = hasProEntitlement(
      customerInfo,
      REVENUECAT_PRO_ENTITLEMENT_ID,
    );
    return {
      restored: entitled,
      hasProEntitlement: entitled,
    };
  }

  async openSubscriptionManagement(): Promise<void> {
    const sdk = getRevenueCatSdk();
    if (this.configured && sdk?.showManageSubscriptions) {
      try {
        await sdk.showManageSubscriptions();
        return;
      } catch {
        // Fall through to official App Store / Google Play management URL.
      }
    }
    await openNativeStoreSubscriptionSettings();
  }
}
