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
  type RevenueCatCustomerInfoUpdateListener,
  type RevenueCatPackage,
} from "./revenuecat-sdk";
import { openNativeStoreSubscriptionSettings } from "./store-management";
import type {
  MobileBillingAdapter,
  MobileBillingPackage,
  MobilePurchaseResult,
  MobileRestoreResult,
} from "./types";

/**
 * Known `react-native-purchases` v11 `PURCHASES_ERROR_CODE` numeric strings
 * and readable enum names so error mapping works across SDK versions without
 * introducing a hard native runtime import.
 */
type RevenueCatErrorCategory =
  | "cancelled"
  | "payment_pending"
  | "already_purchased"
  | "not_allowed"
  | "store_problem"
  | "network"
  | "in_progress"
  | "receipt_in_use"
  | "unknown";

const ERROR_CODE_CATEGORY: Readonly<Record<string, RevenueCatErrorCategory>> = {
  // PURCHASES_ERROR_CODE numeric strings (react-native-purchases v11)
  "1": "cancelled",
  "2": "store_problem",
  "3": "not_allowed",
  "6": "already_purchased",
  "7": "receipt_in_use",
  "10": "network",
  "13": "receipt_in_use",
  "15": "in_progress",
  "20": "payment_pending",
  "32": "network",
  "35": "network",
  // Readable enum identifiers (`userInfo.readableErrorCode` / `readableErrorCode`)
  PURCHASE_CANCELLED_ERROR: "cancelled",
  STORE_PROBLEM_ERROR: "store_problem",
  PURCHASE_NOT_ALLOWED_ERROR: "not_allowed",
  PRODUCT_ALREADY_PURCHASED_ERROR: "already_purchased",
  RECEIPT_ALREADY_IN_USE_ERROR: "receipt_in_use",
  RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR: "receipt_in_use",
  NETWORK_ERROR: "network",
  OFFLINE_CONNECTION_ERROR: "network",
  PRODUCT_REQUEST_TIMED_OUT_ERROR: "network",
  OPERATION_ALREADY_IN_PROGRESS_ERROR: "in_progress",
  PAYMENT_PENDING_ERROR: "payment_pending",
};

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

function classifyRevenueCatError(error: unknown): RevenueCatErrorCategory {
  if (!error || typeof error !== "object") return "unknown";

  const candidate = error as {
    userCancelled?: unknown;
    code?: unknown;
    readableErrorCode?: unknown;
    userInfo?: { readableErrorCode?: unknown };
  };

  if (candidate.userCancelled === true) {
    return "cancelled";
  }

  const tokens = [
    candidate.code !== undefined && candidate.code !== null
      ? String(candidate.code).trim()
      : "",
    typeof candidate.userInfo?.readableErrorCode === "string"
      ? candidate.userInfo.readableErrorCode.trim().toUpperCase()
      : "",
    typeof candidate.readableErrorCode === "string"
      ? candidate.readableErrorCode.trim().toUpperCase()
      : "",
  ];

  for (const token of tokens) {
    if (!token) continue;
    const matched =
      ERROR_CODE_CATEGORY[token] ?? ERROR_CODE_CATEGORY[token.toUpperCase()];
    if (matched) return matched;
  }

  return "unknown";
}

/**
 * Translates raw RevenueCat / StoreKit / Google Play Billing errors into calm,
 * actionable user copy without exposing raw JSON payloads or internal codes.
 */
export function formatRevenueCatError(
  error: unknown,
  action: "purchase" | "restore",
): string {
  const storeName =
    Platform.OS === "ios"
      ? "App Store"
      : Platform.OS === "android"
        ? "Google Play"
        : "store";

  switch (classifyRevenueCatError(error)) {
    case "payment_pending":
      return "Your payment is pending approval. Saves Central Pro will unlock automatically once the store confirms it.";
    case "already_purchased":
      return `You already have an active Saves Central Pro subscription on this ${storeName} account. Tap Restore Purchases to sync it.`;
    case "not_allowed":
      return "In-app purchases are restricted on this device. Check your device or store restrictions and try again.";
    case "store_problem":
      return `Could not reach the ${storeName} right now. Please try again in a moment.`;
    case "network":
      return "Check your internet connection and try again.";
    case "in_progress":
      return "A subscription request is already in progress. Please wait a moment and try again.";
    case "receipt_in_use":
      return `This ${storeName} subscription is already linked to another Saves Central account.`;
    default:
      return action === "restore"
        ? "Could not restore purchases right now. Please try again."
        : "Could not complete your purchase right now. Please try again.";
  }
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

      // Guard against calling `Purchases.configure()` twice across Metro Fast
      // Refresh or user switches by checking the native SDK's configured state.
      const alreadyConfiguredNative = sdk.isConfigured
        ? await sdk.isConfigured().catch(() => this.configured)
        : this.configured;

      if (!alreadyConfiguredNative) {
        sdk.configure({ apiKey, appUserID: trimmedUserId });
        this.configured = true;
        this.configuredUserId = trimmedUserId;
        this.unavailableReason = null;
        return true;
      }

      const currentAppUserId =
        this.configuredUserId ??
        (sdk.getAppUserID ? await sdk.getAppUserID().catch(() => null) : null);

      if (currentAppUserId !== trimmedUserId) {
        await sdk.logIn(trimmedUserId);
      }

      this.configured = true;
      this.configuredUserId = trimmedUserId;
      this.unavailableReason = null;
      return true;
    } catch {
      this.configured = false;
      this.configuredUserId = null;
      this.unavailableReason =
        "Could not initialize in-app purchases right now. Please try again shortly.";
      return false;
    }
  }

  async logOut(): Promise<void> {
    const sdk = getRevenueCatSdk();
    this.configuredUserId = null;
    if (!sdk) {
      this.configured = false;
      return;
    }

    try {
      const configuredNative = sdk.isConfigured
        ? await sdk.isConfigured().catch(() => this.configured)
        : this.configured;
      if (!configuredNative) {
        this.configured = false;
        return;
      }

      // Calling `Purchases.logOut()` on an anonymous RevenueCat user rejects
      // with `LOG_OUT_ANONYMOUS_USER_ERROR` — check `isAnonymous()` first.
      const anonymous = sdk.isAnonymous
        ? await sdk.isAnonymous().catch(() => false)
        : false;
      if (anonymous) {
        return;
      }

      await sdk.logOut();
    } catch {
      // Ignore anonymous-user or transient logout rejections during sign-out.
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
      if (classifyRevenueCatError(caught) === "cancelled") {
        return {
          purchased: false,
          cancelled: true,
          hasProEntitlement: false,
        };
      }
      throw new Error(formatRevenueCatError(caught, "purchase"));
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

    try {
      const customerInfo = await sdk.restorePurchases();
      const entitled = hasProEntitlement(
        customerInfo,
        REVENUECAT_PRO_ENTITLEMENT_ID,
      );
      return {
        restored: entitled,
        hasProEntitlement: entitled,
      };
    } catch (caught) {
      throw new Error(formatRevenueCatError(caught, "restore"));
    }
  }

  onCustomerInfoUpdated(
    listener: (hasProEntitlement: boolean) => void,
  ): () => void {
    const sdk = getRevenueCatSdk();
    if (!this.configured || !sdk?.addCustomerInfoUpdateListener) {
      return () => {};
    }

    const sdkListener: RevenueCatCustomerInfoUpdateListener = (info) => {
      listener(hasProEntitlement(info, REVENUECAT_PRO_ENTITLEMENT_ID));
    };

    try {
      sdk.addCustomerInfoUpdateListener(sdkListener);
    } catch {
      return () => {};
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      try {
        sdk.removeCustomerInfoUpdateListener?.(sdkListener);
      } catch {
        // Ignore teardown errors if the native module was already reset.
      }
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
