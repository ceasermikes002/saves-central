import { Linking, Platform } from "react-native";

const APPLE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
const GOOGLE_PLAY_SUBSCRIPTIONS_URL =
  "https://play.google.com/store/account/subscriptions";

/**
 * Opens the native platform subscription management page for Apple App Store
 * or Google Play. Used as a direct fallback when RevenueCat's
 * `showManageSubscriptions()` sheet is unavailable.
 */
export async function openNativeStoreSubscriptionSettings(): Promise<void> {
  const targetUrl =
    Platform.OS === "ios"
      ? APPLE_SUBSCRIPTIONS_URL
      : Platform.OS === "android"
        ? GOOGLE_PLAY_SUBSCRIPTIONS_URL
        : null;

  if (!targetUrl) {
    throw new Error(
      "Subscription management is only available on iOS and Android devices.",
    );
  }

  const canOpen = await Linking.canOpenURL(targetUrl);
  if (!canOpen) {
    throw new Error(
      Platform.OS === "ios"
        ? "Could not open App Store subscription settings on this device."
        : "Could not open Google Play subscription settings on this device.",
    );
  }
  await Linking.openURL(targetUrl);
}
