/**
 * Intercepts native deep links before Expo Router matches a route.
 *
 * On iOS, `expo-share-intent`'s Share Extension opens the host app with
 * `savescentral://dataUrl=<shareKey>#<type>`. Redirecting that internal URI to
 * `/share?pendingShare=1` avoids Expo Router's unmatched-route screen while
 * `ShareIntentProvider` reads the shared payload from the native App Group.
 */
export function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): string {
  try {
    if (path.includes("dataUrl=")) {
      return "/share?pendingShare=1";
    }
    return path;
  } catch {
    return "/";
  }
}
