import Constants from "expo-constants";
import { Platform } from "react-native";

const DEFAULT_DEV_API_URL =
  Platform.OS === "android" ? "http://10.0.2.2:8080" : "http://localhost:8080";

/**
 * Extracts the host IP/hostname of the running Metro bundler (e.g. `192.168.1.42`
 * from `192.168.1.42:8081`). Returns `null` when running in a standalone build
 * or when Metro itself is bound to loopback.
 */
function getMetroHost(): string | null {
  const rawHostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig
      ?.debuggerHost ??
    null;

  if (!rawHostUri) return null;
  const host = rawHostUri.split(":")[0]?.trim();
  if (!host || host === "localhost" || host === "127.0.0.1") {
    return null;
  }
  const isLanIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const isLocalMdns = host.endsWith(".local");
  if (!isLanIpv4 && !isLocalMdns) {
    return null;
  }
  return host;
}

/**
 * Rewrites `localhost` / `127.0.0.1` so dev URLs work across all targets:
 * - Physical iOS/Android devices via Expo Go / Dev Client -> Metro's LAN host IP
 * - Android Emulator -> `10.0.2.2`
 * - iOS Simulator -> `localhost`
 */
function normalizeDevUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(trimmed);
    const isLoopback =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (!isLoopback) return trimmed;

    const metroHost = getMetroHost();
    if (metroHost) {
      parsed.hostname = metroHost;
      return parsed.toString().replace(/\/+$/, "");
    }

    if (Platform.OS === "android") {
      parsed.hostname = "10.0.2.2";
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // Keep raw string if unparseable.
  }
  return trimmed;
}

export const API_BASE_URL = normalizeDevUrl(
  process.env.EXPO_PUBLIC_API_URL?.trim() || DEFAULT_DEV_API_URL,
);

export const SITE_BASE_URL = normalizeDevUrl(
  process.env.EXPO_PUBLIC_SITE_URL?.trim() || "https://saves-central.xyz",
);

/**
 * Real backend data is used by default. Preview fixtures only activate when
 * `EXPO_PUBLIC_USE_PREVIEW_DATA=true` is explicitly configured.
 */
export const USE_PREVIEW_DATA =
  process.env.EXPO_PUBLIC_USE_PREVIEW_DATA?.trim().toLowerCase() === "true";

/**
 * Public RevenueCat SDK API keys for native Apple App Store / Google Play
 * In-App Purchases. Leave empty in Expo Go or local builds without IAP configured;
 * the mobile billing adapter degrades safely without crashing.
 */
export const REVENUECAT_IOS_API_KEY =
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY?.trim() || "";

export const REVENUECAT_ANDROID_API_KEY =
  process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY?.trim() || "";

/** RevenueCat entitlement identifier configured in the RevenueCat dashboard. */
export const REVENUECAT_PRO_ENTITLEMENT_ID =
  process.env.EXPO_PUBLIC_REVENUECAT_PRO_ENTITLEMENT?.trim() || "pro";
