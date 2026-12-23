# Native Deep Links & Share Sheet Setup

Saves Central mobile supports Universal Links (iOS), Android App Links, custom-scheme callbacks (`savescentral://`), and a quick-save share intake screen (`/share`). This guide covers the production credentials and EAS prebuild steps required to activate each native capability.

---

## 1. iOS Universal Links (Associated Domains)

1. **Confirm bundle ID & entitlement** in `mobile/app.json`:
   ```json
   "ios": {
     "bundleIdentifier": "com.savescentral.app",
     "associatedDomains": ["applinks:saves-central.xyz"]
   }
   ```
2. **Replace `TEAM_ID`** in `frontend/public/.well-known/apple-app-site-association` with your 10-character Apple Developer Team ID (for example `AB12CD34EF.com.savescentral.app`).
3. **Deploy `frontend/`** so `https://saves-central.xyz/.well-known/apple-app-site-association` returns HTTP `200` with `Content-Type: application/json` and zero redirects.
4. **Verify Apple's CDN cache**:
   ```bash
   curl -i https://saves-central.xyz/.well-known/apple-app-site-association
   curl -i https://app-site-association.cdn-apple.com/a/v1/saves-central.xyz
   ```
5. **Test on iOS Simulator**:
   ```bash
   xcrun simctl openurl booted "https://saves-central.xyz/verify-email?token=demo"
   xcrun simctl openurl booted "https://saves-central.xyz/reset-password?token=demo"
   xcrun simctl openurl booted "savescentral://share?url=https%3A%2F%2Fx.com%2Frustlang%2Fstatus%2F1890123456789012345"
   ```

---

## 2. Android App Links (`assetlinks.json`)

1. **Collect SHA-256 certificate fingerprints**:
   - **Production (Google Play App Signing)**: Play Console -> *Setup* -> *App signing* -> copy the **App signing key certificate** SHA-256 fingerprint.
   - **Local debug builds**:
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
     ```
2. **Update `frontend/public/.well-known/assetlinks.json`**: replace `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT` with your colon-separated uppercase SHA-256 fingerprint(s) for package `com.savescentral.app`.
3. **Deploy `frontend/`** so `https://saves-central.xyz/.well-known/assetlinks.json` is reachable with HTTP `200` and no redirects.
4. **Verify on an Android device/emulator**:
   ```bash
   adb shell pm verify-app-links --re-verify com.savescentral.app
   adb shell pm get-app-links com.savescentral.app
   adb shell am start -W -a android.intent.action.VIEW \
     -d "https://saves-central.xyz/verify-email?token=demo" com.savescentral.app
   ```

---

## 3. Custom Scheme Routes

| Deep Link | Route | Purpose |
| --- | --- | --- |
| `savescentral://verify-email?token=...` | `mobile/app/verify-email.tsx` | Verifies email via `GET /api/v1/auth/mobile/verify/:token` |
| `savescentral://reset-password?token=...` | `mobile/app/reset-password.tsx` | Completes password reset via `POST /api/v1/auth/reset` |
| `savescentral://x-callback` | `mobile/app/x-callback.tsx` | Fallback OAuth return route that refreshes library & opens Sync |
| `savescentral://share?url=...` | `mobile/app/share.tsx` | Opens Quick Save intake (`POST /api/v1/items`) |

---

## 4. Native OS Share Sheet (`expo-share-intent` via EAS Prebuild)

Expo Go cannot register an iOS Share Extension target or Android `ACTION_SEND` manifest filter. Activate native Share Sheet integration once you switch to an **EAS Development Build** (`expo-dev-client`):

1. **Install `expo-share-intent`**:
   ```bash
   cd mobile
   npx expo install expo-share-intent expo-dev-client
   ```
2. **Add the config plugin to `mobile/app.json`**:
   ```json
   "plugins": [
     [
       "expo-share-intent",
       {
         "iosActivationRules": {
           "NSExtensionActivationSupportsWebURLWithMaxCount": 1,
           "NSExtensionActivationSupportsText": true
         },
         "androidIntentFilters": ["text/*"]
       }
     ]
   ]
   ```
3. **Provision an iOS App Group**: create `group.com.savescentral.app` in Apple Developer Portal and attach it to both the main app identifier (`com.savescentral.app`) and the Share Extension identifier (`com.savescentral.app.ShareExtension`). EAS Build configures this automatically during `eas build`.
4. **Forward incoming OS shares to `/share`**: in `mobile/app/_layout.tsx`, mount `useShareIntent()` from `expo-share-intent` and navigate whenever a share arrives:
   ```tsx
   const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent();

   useEffect(() => {
     if (!hasShareIntent) return;
     const sharedUrl = shareIntent.webUrl ?? shareIntent.text ?? "";
     if (sharedUrl) {
       router.push({ pathname: "/share", params: { url: sharedUrl } });
     }
     resetShareIntent();
   }, [hasShareIntent, shareIntent, resetShareIntent]);
   ```
5. **Prebuild & run native dev client**:
   ```bash
   cd mobile
   npx expo prebuild --clean
   npx expo run:ios   # or npx expo run:android
   ```
