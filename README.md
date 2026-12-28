# Saves Central

Saves Central is a private personal library for collecting, organizing, and browsing saved social posts out of the feed. The repository contains a Rust/Axum API backend backed by PostgreSQL, a Next.js web application, and a standalone React Native / Expo mobile client.

**Instagram** (JSON export import), **X** (OAuth 2.0 PKCE bookmark sync with scheduled refreshes), **YouTube** (public & unlisted playlist auto-sync via YouTube Data API v3 with 7-day refreshes and full descriptions/hashtags, plus optional Google Takeout CSV import for private Watch Later), **Pinterest** (privacy archive `pins/*.html` import plus API v5 OAuth board/pin sync), and **TikTok** (Favorite Videos JSON export import with collection names) are all connected end-to-end.

## Key features

- **Account authentication & recovery (`rs-auth`):** Email/password signup and login with PostgreSQL-backed sessions, signed HTTP-only cookies on web, SecureStore Bearer tokens on mobile, Resend email verification (with resend cooldown), forgot/reset password (revoking active sessions), profile/avatar management, and permanent account deletion.
- **Instagram saves:** Transactional import of Instagram `saved_posts.json` and `saved_collections.json` exports, Latin-1/Windows-1252 mojibake caption repair, Reels/post embed viewer, and discrepancy reporting.
- **X bookmarks (included free):** OAuth 2.0 PKCE connection with AES-256-GCM encrypted tokens, automatic 14-day background sync, 24-hour manual refresh cooldown, X Premium folder support, and a dedicated post reader view.
- **YouTube playlists (included free):** Auto-sync unlimited public or unlisted YouTube playlist URLs via the YouTube Data API v3 (`YOUTUBE_API_KEY`, no Google OAuth required) with 7-day background refreshes, 1-hour manual refresh cooldown, full video titles/channels/descriptions/hashtags/thumbnails for rich keyword & Gemini AI search, and privacy-enhanced video embeds—plus optional Google Takeout CSV import (`playlists.csv` and `*-videos.csv`, such as `Watch later-videos.csv`) for private Watch Later.
- **Pinterest pins & boards:** Transactional import of Pinterest privacy archive HTML exports (`pinterest/pins/0001.html`, …) plus optional Pinterest API v5 OAuth sync, direct `i.pinimg.com` image rendering with Story Pin slide support, subtle `Secret`/`Unavailable` status badges, automatic stripping of export IP addresses, and board collection management.
- **TikTok favorites:** Transactional import of TikTok `user_data_tiktok.json` exports with Favorite Videos and Favorite Collection names ready to organize out of `Other`.
- **Collections, search & AI search:** Multi-platform collections (`?platform=instagram|x|youtube|pinterest|tiktok`), keyset/page pagination, accent-insensitive keyword search, Gemini AI search, manual collections, and organizing unassigned `Other` saves while preserving imported/synced structures across re-imports.
- **Billing & Plans (Free vs. Pro $9/mo):** Multi-provider subscription billing via **Polar** (Web Merchant of Record — Cards, Apple Pay, Google Pay) and **RevenueCat** (iOS App Store & Google Play IAP), with monthly quota enforcement, cross-platform double-billing protection, and an automatic 1-year 100%-discount Founding Pro backfill for pre-existing users.
- **Settings workspace:** Dedicated `/settings/profile`, `/settings/billing`, `/settings/instagram`, `/settings/x`, `/settings/youtube`, `/settings/pinterest`, and `/settings/tiktok` screens.

## Billing & Plans

| Tier | Price | Included |
| --- | --- | --- |
| **Free** | `$0` (forever) | Unlimited archive imports (Instagram, Pinterest, TikTok, YouTube Watch Later CSV), X OAuth bookmark sync (14-day auto-refresh), unlimited YouTube playlist auto-sync (7-day auto-refresh), instant keyword search across all saves, **10 Gemini AI searches/month**, up to **5 manual collections** |
| **Pro** | `$9 / month` | Everything in Free, **200 Gemini AI searches/month**, **Native Mobile Share Sheet saving** (iOS & Android), **MCP server access** for AI assistants, **unlimited manual collections** |

- **Web checkout & customer portal:** Powered by [Polar](https://polar.sh) (`POST /api/v1/billing/checkout`, `POST /api/v1/billing/portal`, `POST /api/v1/webhooks/polar`).
- **Mobile IAP:** Powered by [RevenueCat](https://www.revenuecat.com/) for Apple App Store & Google Play (`POST /api/v1/webhooks/revenuecat`, `POST /api/v1/billing/sync`).
- **Early adopter backfill:** Migration `0011_billing.sql` automatically grants every pre-existing account a 1-year 100%-discount Pro subscription (`provider = 'early_adopter'`).

## Repository layout

| Path | Purpose |
| --- | --- |
| [`backend/`](./backend/) | Rust/Axum API (`routes/`, `billing/`, `error.rs`, `platforms/`, `repositories/`), PostgreSQL migrations (`0001`–`0011`), `rs-auth` + Resend emails, Docker/Fly config, and OAuth/billing integrations |
| [`frontend/`](./frontend/) | Next.js App Router web app, same-origin API proxies, landing page (`/#pricing`), auth/recovery pages, library, and settings/billing workspace |
| [`mobile/`](./mobile/) | Standalone React Native + Expo iOS/Android client with Share Sheet intake, native post viewer, and RevenueCat billing adapter |
| [`docs/frontend-integration.md`](./docs/frontend-integration.md) | Backend API shape and frontend integration notes |
| [`docs/postman.md`](./docs/postman.md) | Postman walkthrough for auth, account, Instagram imports, X sync, and collection APIs |

## Requirements

- Rust toolchain with Cargo
- PostgreSQL
- Node.js and pnpm
- Optional: [Resend](https://resend.com/) API key for real verification and password-reset emails (falls back to structured dev logs when unset)
- Optional: X Developer Portal / Pinterest Developer Portal OAuth 2.0 credentials
- Optional: Google Cloud [YouTube Data API v3](https://developers.google.com/youtube/v3) API key (`YOUTUBE_API_KEY`) for automatic public/unlisted playlist syncing
- Optional: [Polar](https://polar.sh) and/or [RevenueCat](https://www.revenuecat.com/) credentials for subscription billing

## Run locally

Both services load layered `.env` files automatically in development mode (`.env.development.local` > `.env.local` > `.env.development` > `.env`), so running in dev uses local URLs and ports (`http://localhost:3000` for the frontend, `http://localhost:8080` for the backend) even if `.env` contains deployed URLs:

- **`backend/.env.development`** (loaded by `cargo run` / `APP_ENV=development`, ignored in release builds and `APP_ENV=production`) sets `PORT=8080`, `AUTH_COOKIE_SECURE=false`, `FRONTEND_URL=http://localhost:3000`, and `X_REDIRECT_URI=http://localhost:3000/api/v1/integrations/x/callback`.
- **`frontend/.env.development`** (loaded by `pnpm dev`, ignored by `pnpm build` / `pnpm start` / production) sets `BACKEND_URL=http://localhost:8080` and `NEXT_PUBLIC_SITE_URL=http://localhost:3000`.

1. Configure your secrets in `backend/.env` (see [`backend/.env.example`](./backend/.env.example); put machine-specific dev overrides like a local `DATABASE_URL` in `backend/.env.development.local`):

   ```dotenv
   DATABASE_URL=postgres://USER:PASSWORD@localhost/DATABASE
   # Optional direct (non-pooler) URL for startup migrations on Neon; auto-derived from `-pooler` URLs when omitted
   # DATABASE_URL_UNPOOLED=
   AUTH_SECRET=replace-with-a-random-secret-at-least-32-bytes-long

   # Optional: Resend email verification & password reset
   RESEND_API_KEY=
   RESEND_FROM_EMAIL="Saves Central <noreply@yourdomain.com>"

   # Optional: X (Twitter) & Pinterest OAuth 2.0 sync
   X_CLIENT_ID=
   X_CLIENT_SECRET=
   PINTEREST_CLIENT_ID=
   PINTEREST_CLIENT_SECRET=

   # Optional: YouTube Data API v3 key for automatic public/unlisted playlist syncing
   YOUTUBE_API_KEY=

   # Optional: Gemini API for context-aware AI search on All Saves
   GEMINI_API_KEY=

   # Optional: Multi-provider billing (Polar web MoR + RevenueCat iOS/Android IAP)
   # BILLING_FREE_AI_SEARCH_LIMIT=10
   # BILLING_PRO_AI_SEARCH_LIMIT=200
   # BILLING_FREE_MANUAL_COLLECTION_LIMIT=5
   # POLAR_ACCESS_TOKEN=
   # POLAR_PRODUCT_ID=
   # POLAR_WEBHOOK_SECRET=
   # POLAR_EARLY_ADOPTER_DISCOUNT_ID=
   # POLAR_USE_SANDBOX=false
   # REVENUECAT_API_KEY=
   # REVENUECAT_WEBHOOK_AUTH_HEADER=
   # REVENUECAT_WEBHOOK_SIGNING_SECRET=
   # REVENUECAT_ENTITLEMENT_ID=pro
   ```

   `AUTH_COOKIE_SECURE` defaults to `false` in development (`cargo run`) and `true` in production (`cargo build --release` / `APP_ENV=production`). When `RESEND_API_KEY` is set, email verification is enabled automatically (override with `AUTH_REQUIRE_EMAIL_VERIFICATION=false` in `backend/.env.development.local` to bypass locally).

2. Start the backend on port `8080` (SQL migrations apply automatically at startup):

   ```sh
   cd backend
   cargo run
   ```

3. Start the Next.js frontend on port `3000` (automatically proxies to `http://localhost:8080` via `frontend/.env.development`):

   ```sh
   cd frontend
   pnpm install
   pnpm dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

4. Optionally start the mobile app (see [`mobile/README.md`](./mobile/README.md)):

   ```sh
   cd mobile
   pnpm install
   pnpm start
   ```

The web frontend routes all browser API calls through same-origin Next.js route handlers (`frontend/app/api/v1/**`), which proxy to `BACKEND_URL` while forwarding session cookies cleanly without exposing the backend URL or requiring browser CORS.

## API overview

### Health & Public Webhooks

- `GET /health` — lightweight liveness probe returning `{ "status": "ok" }` without waking serverless PostgreSQL databases.
- `POST /api/v1/webhooks/polar` — Polar Standard Webhooks receiver (HMAC signature verified + deduplicated).
- `POST /api/v1/webhooks/revenuecat` — RevenueCat webhook receiver (Bearer/header or HMAC signature verified + deduplicated).

### Authentication & recovery (`/api/v1/auth`)

- `POST /api/v1/auth/signup` — register an account (`email`, `password`, optional `name`).
- `POST /api/v1/auth/login` — authenticate with `email` and `password` (`403` when email verification is enabled and pending).
- `GET /api/v1/auth/session` — return the active user and session (`401` when signed out).
- `POST /api/v1/auth/logout` — revoke the active session and clear the cookie.
- `GET /api/v1/auth/verify/{token}` — verify a single-use email verification token and sign the user in (proxied as `POST /api/v1/auth/verify` from the frontend).
- `POST /api/v1/auth/resend-verification` — resend a verification link (`60s` per-address cooldown, anti-enumeration `200`).
- `POST /api/v1/auth/forgot-password` — send a password reset link (`60s` per-address cooldown, anti-enumeration `200`).
- `POST /api/v1/auth/reset` — reset password with a single-use token and revoke all existing sessions (proxied as `POST /api/v1/auth/reset-password` from the frontend).

### Protected endpoints (require signed session cookie or mobile Bearer token)

- **Account:** `GET /api/v1/account`, `PATCH /api/v1/account/profile`, `DELETE /api/v1/account`.
- **Billing:** `GET /api/v1/billing/status`, `POST /api/v1/billing/checkout`, `POST /api/v1/billing/portal`, `POST /api/v1/billing/sync`.
- **Archive imports:** `POST /api/v1/imports/instagram`, `POST /api/v1/imports/youtube`, `POST /api/v1/imports/pinterest`, `POST /api/v1/imports/tiktok`, `GET /api/v1/imports/status`, `GET /api/v1/imports/{id}`.
- **YouTube playlist auto-sync:** `GET/POST/DELETE /api/v1/integrations/youtube/*` (list, link, sync, and unlink public & unlisted YouTube playlists via YouTube Data API v3).
- **X & Pinterest OAuth sync:** `GET/POST/DELETE /api/v1/integrations/x/{status,connect,callback,sync,disconnect}`, `GET/POST/DELETE /api/v1/integrations/pinterest/{status,connect,callback,sync,disconnect}`.
- **Collections & organization (`?platform=instagram|x|youtube|pinterest|tiktok`):**
  - `GET /api/v1/items`, `POST /api/v1/items`, `POST /api/v1/items/ai-search`
  - `GET /api/v1/collections`, `POST /api/v1/collections`
  - `PATCH /api/v1/collections/{id}`, `DELETE /api/v1/collections/{id}`
  - `GET /api/v1/collections/{id}/items`, `POST /api/v1/collections/{id}/items`
  - `DELETE /api/v1/collections/{id}/items/{item_id}`, `POST /api/v1/items/{item_id}/move`

See the [backend README](./backend/README.md), [frontend README](./frontend/README.md), [mobile README](./mobile/README.md), [Postman walkthrough](./docs/postman.md), and [frontend integration guide](./docs/frontend-integration.md) for full details.

## Validate

Run backend unit tests from `backend/`:

```sh
cargo test
```

Run live PostgreSQL integration tests (uses isolated temporary schemas and cleans up after itself):

```sh
cargo test -- --ignored
```

Run frontend typecheck, lint, and production build from `frontend/`:

```sh
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

Run mobile typecheck from `mobile/`:

```sh
pnpm typecheck
```

## Platform architecture

Each social platform owns its API adapter, response mapping, and post renderer. To add a platform, register it in `frontend/app/platforms/platform-registry.ts`, add its API adapter under `frontend/app/lib/platforms/`, and implement its renderer under `frontend/app/components/platforms/`. See the [frontend README](./frontend/README.md) for details.
