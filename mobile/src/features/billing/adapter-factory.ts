import { Platform } from "react-native";
import { USE_PREVIEW_DATA } from "@/api/config";
import { RevenueCatBillingAdapter } from "./revenuecat-adapter";
import { UnconfiguredMobileBillingAdapter } from "./unconfigured-adapter";
import type { MobileBillingAdapter } from "./types";

/**
 * Creates the active mobile billing provider adapter for the current runtime.
 */
export function createMobileBillingAdapter(): MobileBillingAdapter {
  if (USE_PREVIEW_DATA) {
    return new UnconfiguredMobileBillingAdapter(
      "In-app purchases are disabled in offline preview mode.",
    );
  }
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return new UnconfiguredMobileBillingAdapter(
      "In-app purchases are only available on iOS and Android devices.",
    );
  }
  return new RevenueCatBillingAdapter();
}
