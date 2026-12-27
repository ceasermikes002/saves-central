import type { ConfigContext, ExpoConfig } from "expo/config";
import { withAndroidManifest, type ConfigPlugin } from "expo/config-plugins";

/**
 * Forces `.MainActivity` to use `android:launchMode="singleTop"`.
 *
 * React Native / Expo defaults to `singleTask`, which can cancel Google Play
 * Billing purchases when users switch to a banking app or browser for 3DS
 * verification. `singleTop` preserves Play Billing 3DS returns while remaining
 * compatible with `expo-share-intent` and deep links.
 */
const withSingleTopLaunchMode: ConfigPlugin = (expoConfig) =>
  withAndroidManifest(expoConfig, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    const activities = application?.activity;
    if (Array.isArray(activities)) {
      const mainActivity = activities.find((activity) => {
        const name = activity.$?.["android:name"];
        return name === ".MainActivity" || name?.endsWith(".MainActivity");
      });
      if (mainActivity?.$) {
        mainActivity.$["android:launchMode"] = "singleTop";
      }
    }
    return mod;
  });

/**
 * Dynamic Expo config layering environment-gated capabilities onto `app.json`.
 *
 * `associatedDomains` adds `com.apple.developer.associated-domains`, which causes
 * Expo CLI to require a Keychain signing certificate even for iOS Simulator builds.
 * We attach it automatically on EAS builds (or when `EXPO_ENABLE_ASSOCIATED_DOMAINS=1`)
 * so local Simulator development and Share Extension testing work without signing setup.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const enableAssociatedDomains =
    process.env.EAS_BUILD === "true" ||
    process.env.EXPO_ENABLE_ASSOCIATED_DOMAINS === "1";

  const baseConfig: ExpoConfig = {
    ...config,
    name: config.name ?? "Saves Central",
    slug: config.slug ?? "saves-central",
    ios: {
      ...config.ios,
      ...(enableAssociatedDomains
        ? { associatedDomains: ["applinks:saves-central.xyz"] }
        : {}),
    },
  };

  return withSingleTopLaunchMode(baseConfig);
};
