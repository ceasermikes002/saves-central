import Constants, { ExecutionEnvironment } from "expo-constants";
import { NativeModules, Platform } from "react-native";

/**
 * Minimal typed surface of `react-native-purchases` used by Saves Central.
 *
 * Keeping this interface decoupled from a hard static import lets Expo Go,
 * TypeScript, and Metro bundle cleanly even before `react-native-purchases`
 * is installed and linked in a native development build (`eas build` or
 * `npx expo run:ios` / `npx expo run:android`).
 *
 * To activate native StoreKit / Google Play Billing after installing the SDK:
 *   1. `pnpm add react-native-purchases` in `mobile/`
 *   2. Rebuild the native dev client (`npx expo prebuild` / `eas build`)
 *   3. In app startup (e.g. `mobile/app/_layout.tsx`), register the SDK:
 *        import Purchases, { LOG_LEVEL } from "react-native-purchases";
 *        registerRevenueCatSdk(Purchases, LOG_LEVEL);
 */

export interface RevenueCatLogLevelMap {
  DEBUG: string;
  INFO?: string;
  WARN: string;
  ERROR?: string;
}

export interface RevenueCatEntitlementInfo {
  identifier: string;
  isActive: boolean;
  productIdentifier?: string;
  expirationDate?: string | null;
}

export interface RevenueCatCustomerInfo {
  entitlements: {
    active: Record<string, RevenueCatEntitlementInfo | undefined>;
  };
  managementURL?: string | null;
}

export interface RevenueCatStoreProduct {
  identifier: string;
  title: string;
  description: string;
  price: number;
  priceString: string;
  currencyCode: string;
  subscriptionPeriod?: string | null;
}

export interface RevenueCatPackage {
  identifier: string;
  packageType: string;
  product: RevenueCatStoreProduct;
}

export interface RevenueCatOffering {
  identifier: string;
  availablePackages: RevenueCatPackage[];
  monthly?: RevenueCatPackage | null;
  annual?: RevenueCatPackage | null;
}

export interface RevenueCatOfferings {
  current: RevenueCatOffering | null;
  all?: Record<string, RevenueCatOffering | undefined>;
}

export type RevenueCatCustomerInfoUpdateListener = (
  customerInfo: RevenueCatCustomerInfo,
) => void;

export interface RevenueCatSdk {
  setLogLevel(level: string): Promise<void> | void;
  configure(configuration: { apiKey: string; appUserID?: string | null }): void;
  isConfigured?: () => Promise<boolean>;
  isAnonymous?: () => Promise<boolean>;
  getAppUserID?: () => Promise<string>;
  logIn(appUserID: string): Promise<{ customerInfo: RevenueCatCustomerInfo; created: boolean }>;
  logOut(): Promise<RevenueCatCustomerInfo>;
  getOfferings(): Promise<RevenueCatOfferings>;
  purchasePackage(
    aPackage: RevenueCatPackage,
  ): Promise<{ customerInfo: RevenueCatCustomerInfo }>;
  restorePurchases(): Promise<RevenueCatCustomerInfo>;
  getCustomerInfo(): Promise<RevenueCatCustomerInfo>;
  addCustomerInfoUpdateListener?: (
    listener: RevenueCatCustomerInfoUpdateListener,
  ) => void;
  removeCustomerInfoUpdateListener?: (
    listener: RevenueCatCustomerInfoUpdateListener,
  ) => boolean;
  showManageSubscriptions?: () => Promise<void>;
}

let registeredSdk: RevenueCatSdk | null = null;
let registeredLogLevels: RevenueCatLogLevelMap = {
  DEBUG: "DEBUG",
  WARN: "WARN",
};

/**
 * Registers the `react-native-purchases` default export at app startup so
 * `RevenueCatBillingAdapter` can invoke native IAP APIs safely.
 */
export function registerRevenueCatSdk(
  sdk: RevenueCatSdk,
  logLevels?: Partial<RevenueCatLogLevelMap>,
): void {
  registeredSdk = sdk;
  if (logLevels) {
    registeredLogLevels = {
      DEBUG: logLevels.DEBUG ?? "DEBUG",
      WARN: logLevels.WARN ?? "WARN",
      INFO: logLevels.INFO,
      ERROR: logLevels.ERROR,
    };
  }
}

export function getRevenueCatSdk(): RevenueCatSdk | null {
  return registeredSdk;
}

export function getRevenueCatLogLevels(): RevenueCatLogLevelMap {
  return registeredLogLevels;
}

/** Returns true when executing inside the Expo Go sandbox (custom native modules unavailable). */
export function isRunningInExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

/**
 * Verifies the native `RNPurchases` module is linked in the running binary before
 * invoking any RevenueCat JS wrapper that would otherwise throw an invariant violation.
 */
export function isRevenueCatNativeModuleLinked(): boolean {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return false;
  }
  if (isRunningInExpoGo()) {
    return false;
  }
  const modules = NativeModules as Record<string, unknown> | undefined;
  return Boolean(modules?.RNPurchases);
}
