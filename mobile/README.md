# Saves Central — Mobile (React Native + Expo)

Standalone iOS and Android client for Saves Central, kept cleanly separated from the Next.js web UI in `../frontend/`.

## Folder structure

```text
mobile/
├── app/                          # Expo Router screens (thin route wrappers only)
│   ├── _layout.tsx               # Root fonts, safe-area, auth, billing & library providers, Stack
│   ├── index.tsx                 # Auth-aware initial redirect
│   ├── (auth)/                   # Unauthenticated stack (login, signup, forgot, verify)
│   ├── (tabs)/                   # Authenticated tab bar (Saves, Collections, Sync, Settings)
│   ├── collection/[id].tsx       # Collection items view
│   ├── post/[id].tsx             # Native post reader & on-demand embed viewer
│   ├── share.tsx                 # Mobile Share Sheet & quick-link intake (Pro-gated)
│   ├── settings/billing.tsx      # Native Billing & Plan screen (IAP, usage meters, Restore Purchases)
│   └── settings/[platform].tsx   # Per-platform workspace screen
├── assets/images/                # Brand icons & splash assets
└── src/
    ├── api/                      # Direct Rust/Axum JSON client (incl. billing.ts) + SecureStore token helpers
    ├── components/
    │   ├── library/              # SearchBar (with AI toggle), PlatformFilterBar, MoveCollectionModal
    │   ├── platforms/            # PlatformBadge, PlatformIcon, SavedPostCard
    │   └── ui/                   # Reusable native primitives (Button, Input, Chip, EmptyState, ScreenHeader, UserAvatar)
    ├── features/                 # Feature-level screen implementations
    │   ├── auth/
    │   ├── billing/              # BillingScreen, ProBadge, ProUpgradeCard, MobileBillingAdapter, RevenueCatBillingAdapter
    │   ├── collections/
    │   ├── library/
    │   ├── settings/
    │   ├── share/                # Pro-gated Share Sheet intake screen
    │   └── sync/
    ├── state/                    # AuthProvider, BillingProvider, LibraryProvider, preview fixtures
    ├── theme/                    # Design tokens (warm paper #FFFDF8, ink #050406, accent #B4F81A, Outfit)
    └── types/                    # Domain & API TypeScript interfaces (incl. billing.ts)
```

## Mobile billing architecture

Mobile subscriptions are architected behind a provider-neutral adapter boundary so Expo Go, preview mode, and TypeScript work cleanly even before the native IAP SDK is linked:

- **`MobileBillingAdapter` (`src/features/billing/types.ts`):** Interface for configuring IAP, loading offerings/packages, purchasing Pro, restoring purchases, and opening native store subscription management.
- **`RevenueCatBillingAdapter` (`src/features/billing/revenuecat-adapter.ts`):** Implements `MobileBillingAdapter` against RevenueCat (`react-native-purchases`), syncing purchases back to the Rust backend via `POST /api/v1/billing/sync` (`provider: "revenuecat"`). Falls back gracefully to `UnconfiguredMobileBillingAdapter` in Expo Go or offline preview mode.
- **`BillingProvider` (`src/state/billing-context.tsx`):** Loads `/api/v1/billing/status`, identifies the user with the active adapter, exposes `status`, `isPro`, `isEarlyAdopter`, `isManagedOnWeb`, `purchasePro()`, `restorePurchases()`, and `openSubscriptionManagement()`, and prevents double-billing when a subscription is already managed on the web via Polar.
- **Pro UI & Share Sheet gating:**
  - `/settings/billing` (`BillingScreen`) renders the current plan, Founding Member / web-managed callouts, monthly Gemini AI & manual collection usage meters, native IAP purchase flow, auto-renewal disclosure, native store management, and the mandatory **Restore Purchases** button.
  - `/share` (`ShareIntakeScreen`) gates native Share Sheet & quick-link saving behind `entitlements.mobileShareEnabled`, displaying `<ProUpgradeCard feature="mobile_share" />` for Free users.
  - `<ProBadge />` and `<ProAvatarPip />` (`src/features/billing/pro-badge.tsx`) display the obsidian-and-champagne Pro medallion beside the user's name in Settings, Billing, and on the Library header avatar.

### Enabling native iOS / Android In-App Purchases (RevenueCat)

Expo Go cannot load custom native StoreKit / Google Play Billing modules. To enable real native IAP in a development or production build:

1. Install the RevenueCat SDK in `mobile/`:

   ```sh
   cd mobile
   pnpm add react-native-purchases
   ```

2. Add your public RevenueCat SDK keys to `mobile/.env` (see [`mobile/.env.example`](./.env.example)):

   ```dotenv
   EXPO_PUBLIC_REVENUECAT_IOS_KEY=appl_...
   EXPO_PUBLIC_REVENUECAT_ANDROID_KEY=goog_...
   EXPO_PUBLIC_REVENUECAT_PRO_ENTITLEMENT=pro
   ```

3. Register the SDK once at app startup in `mobile/app/_layout.tsx`:

   ```ts
   import Purchases, { LOG_LEVEL } from "react-native-purchases";
   import { registerRevenueCatSdk } from "@/features/billing";

   registerRevenueCatSdk(Purchases, LOG_LEVEL);
   ```

4. Rebuild the native dev client or release binary (`npx expo prebuild` / `npx expo run:ios` / `npx expo run:android` / `eas build`).

## Run locally

```sh
cd mobile
cp .env.example .env
pnpm install
pnpm start
```

- Press `i` for iOS Simulator or `a` for Android Emulator, or scan the QR code in Expo Go.
- Set `EXPO_PUBLIC_USE_PREVIEW_DATA=true` in `.env` for offline UI preview fixtures, or leave it `false` with `EXPO_PUBLIC_API_URL` pointing to your Rust backend.

## Validate

```sh
pnpm typecheck
```
