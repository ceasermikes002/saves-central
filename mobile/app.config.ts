import type { ConfigContext, ExpoConfig } from "expo/config";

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

  return {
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
};
