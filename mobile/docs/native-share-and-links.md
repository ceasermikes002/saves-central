# Native Deep Links & Share Sheet Setup

Saves Central mobile supports Universal Links (iOS), Android App Links, custom-scheme callbacks (`savescentral://`), and a quick-save share intake screen (`/share`). This guide covers the production credentials and EAS prebuild steps required to activate each native capability.

---

## 1. iOS Universal Links (Associated Domains)

1. **Confirm bundle ID & entitlement** in `mobile/app.json` and `mobile/app.config.ts`:
   `app.config.ts` automatically attaches `"associatedDomains": ["applinks:saves-central.xyz"]` during EAS builds (`EAS_BUILD=true`) or when `EXPO_ENABLE_ASSOCIATED_DOMAINS=1` is set locally, keeping local iOS Simulator builds free of code-signing certificate requirements.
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

## 4. Native OS Share Sheet (`expo-share-intent` + EAS Dev Build)

Native "Share with Saves Central" is pre-configured for both **iOS** and **Android** via `expo-share-intent` and `expo-dev-client`:

- **`mobile/app.json`**: configures the `expo-share-intent` plugin with iOS URL/webpage/text activation rules, Share Extension name (`Saves Central Share`), bundle ID (`com.savescentral.app.ShareExtension`), App Group (`group.com.savescentral.app`), and Android `text/*` `ACTION_SEND` intent filters.
- **`mobile/app/+native-intent.tsx`**: intercepts iOS Share Extension `savescentral://dataUrl=...` wakes and routes them cleanly to `/share?pendingShare=1`.
- **`mobile/app/_layout.tsx` & `mobile/app/index.tsx`**: wraps the app in `ShareIntentProvider` and forwards incoming OS shares straight into `/share` with `autoSave=1`.
- **`mobile/src/features/share/share-intake-screen.tsx`**: immediately saves incoming OS shares into `Other` (`POST /api/v1/items`) and presents an instant confirmation screen with optional one-tap collection filing (including inline `+ New` collection creation) and an optional note editor.
- **`mobile/eas.json`**: defines `development`, `development-simulator`, `preview`, and `production` EAS build profiles.

> Expo Go cannot register an iOS Share Extension target or Android `ACTION_SEND` intent filter (the JS module disables cleanly in Expo Go). Use a native development build to test the OS share sheet:

### Local native dev build

```bash
cd mobile
npx expo prebuild --clean
npx expo run:ios      # iOS Simulator / device
npx expo run:android  # Android Emulator / device
```

### EAS cloud dev build (real devices)

1. Provision the iOS App Group `group.com.savescentral.app` in Apple Developer Portal and attach it to `com.savescentral.app` and `com.savescentral.app.ShareExtension` (EAS CLI can manage this automatically during `eas build`).
2. Run:
   ```bash
   cd mobile
   eas build --profile development --platform all
   ```

### Quick deep-link smoke test

```bash
# iOS Simulator (simulates instant-save share handoff)
xcrun simctl openurl booted "savescentral://share?url=https%3A%2F%2Fx.com%2Frustlang%2Fstatus%2F1890123456789012345&autoSave=1"

# Android Emulator
adb shell am start -W -a android.intent.action.SEND -t text/plain \
  --es android.intent.extra.TEXT "https://www.tiktok.com/@tiktok/video/7106594312292453675" \
  com.savescentral.app
```
