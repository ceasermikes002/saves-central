# Saves Central — Mobile (React Native + Expo)

Standalone iOS and Android client for Saves Central, kept cleanly separated from the Next.js web UI in `../frontend/`.

## Folder structure

```text
mobile/
├── app/                          # Expo Router screens (thin route wrappers only)
│   ├── _layout.tsx               # Root fonts, safe-area, auth & library providers, Stack
│   ├── index.tsx                 # Auth-aware initial redirect
│   ├── (auth)/                   # Unauthenticated stack (login, signup, forgot, verify)
│   ├── (tabs)/                   # Authenticated tab bar (Saves, Collections, Sync, Settings)
│   ├── collection/[id].tsx       # Collection items view
│   ├── post/[id].tsx             # Native post reader & on-demand embed viewer
│   └── settings/[platform].tsx   # Per-platform workspace screen
├── assets/images/                # Brand icons & splash assets
└── src/
    ├── api/                      # Direct Rust/Axum JSON client + SecureStore token helpers
    ├── components/
    │   ├── library/              # SearchBar (with AI toggle), PlatformFilterBar, MoveCollectionModal
    │   ├── platforms/            # PlatformBadge, PlatformIcon, SavedPostCard
    │   └── ui/                   # Reusable native primitives (Button, Input, Chip, EmptyState, ScreenHeader)
    ├── features/                 # Feature-level screen implementations
    │   ├── auth/
    │   ├── collections/
    │   ├── library/
    │   ├── settings/
    │   └── sync/
    ├── state/                    # AuthProvider, LibraryProvider, preview fixtures
    ├── theme/                    # Design tokens (warm paper #FFFDF8, ink #050406, accent #B4F81A, Outfit)
    └── types/                    # Domain & API TypeScript interfaces
```

## Run locally

```sh
cd mobile
cp .env.example .env
pnpm install
pnpm start
```

- Press `i` for iOS Simulator or `a` for Android Emulator, or scan the QR code in Expo Go.
- By default `EXPO_PUBLIC_USE_PREVIEW_DATA=true` so you can explore and refine the full UI right away. Set it to `false` and point `EXPO_PUBLIC_API_URL` at your Rust backend once mobile Bearer token auth is enabled.

## Validate

```sh
pnpm typecheck
```
