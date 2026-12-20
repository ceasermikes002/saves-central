# Saves Central

Saves Central is a private personal library for collecting, organizing, and browsing saved social posts out of the feed. The repository contains a Rust/Axum API backend backed by PostgreSQL and a Next.js frontend.

**Instagram** (JSON export import), **X** (OAuth 2.0 PKCE bookmark sync with scheduled refreshes), **YouTube** (Google Takeout playlist CSV import with automatic oEmbed title/channel enrichment), and **Pinterest** (privacy archive `pins/*.html` import with direct `i.pinimg.com` image rendering and boards) are connected end-to-end. **TikTok** has a frontend placeholder ready for future integration.

## Key features

- **Account authentication & recovery (`rs-auth`):** Email/password signup and login with PostgreSQL-backed sessions, signed HTTP-only cookies, Resend email verification (with resend cooldown), forgot/reset password (revoking active sessions), profile management, and permanent account deletion.
- **Instagram saves:** Transactional import of Instagram `saved_posts.json` and `saved_collections.json` exports, Latin-1/Windows-1252 mojibake caption repair, Reels/post embed viewer, and discrepancy reporting.
- **X bookmarks:** OAuth 2.0 PKCE connection with AES-256-GCM encrypted tokens, automatic 14-day background sync, 24-hour manual refresh cooldown, X Premium folder support, and a dedicated post reader view.
- **YouTube playlists:** Transactional import of Google Takeout `playlists.csv` and `*-videos.csv` exports (such as `Watch later-videos.csv`), keyless oEmbed title/channel enrichment, privacy-enhanced video embeds, and manual collection organization.
- **Pinterest pins & boards:** Transactional import of Pinterest privacy archive HTML exports (`pinterest/pins/0001.html`, …), direct `i.pinimg.com` image rendering with Story Pin slide support, subtle `Secret`/`Unavailable` status badges, automatic stripping of export IP addresses, and board collection management.
- **Collections & organization:** Multi-platform collections (`?platform=instagram|x|youtube|pinterest`), keyset/page pagination, keyword & Gemini AI search, manual collections, and organizing unassigned `Other` saves while preserving imported/synced structures across re-imports.
- **Settings workspace:** Dedicated `/settings/profile`, `/settings/instagram`, `/settings/x`, `/settings/youtube`, and `/settings/pinterest` screens for account management and bulk collection organization.

## Repository layout

| Path | Purpose |
| --- | --- |
| [`backend/`](./backend/) | Rust/Axum API (`routes/`, `error.rs`, `platforms/`, `repositories/`), PostgreSQL migrations, `rs-auth` + Resend emails, Docker/Fly config, and X OAuth bookmark sync |
| [`frontend/`](./frontend/) | Next.js App Router UI, same-origin API proxies, auth/recovery pages, library, and settings workspace |
| [`docs/frontend-integration.md`](./docs/frontend-integration.md) | Backend API shape and frontend integration notes |
| [`docs/postman.md`](./docs/postman.md) | Postman walkthrough for auth, account, Instagram imports, X sync, and collection APIs |

## Requirements

- Rust toolchain with Cargo
- PostgreSQL
- Node.js and pnpm
- Optional: [Resend](https://resend.com/) API key for real verification and password-reset emails (falls back to structured dev logs when unset)
- Optional: X Developer Portal OAuth 2.0 credentials for X bookmark sync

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

   # Optional: X (Twitter) OAuth 2.0 PKCE bookmark sync
   X_CLIENT_ID=
   X_CLIENT_SECRET=

   # Optional: Gemini API for context-aware AI search on All Saves
   GEMINI_API_KEY=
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

The frontend routes all browser API calls through same-origin Next.js route handlers (`frontend/app/api/v1/**`), which proxy to `BACKEND_URL` while forwarding session cookies cleanly without exposing the backend URL or requiring browser CORS.

## API overview

### Health

- `GET /health` — lightweight liveness probe returning `{ "status": "ok" }` without waking serverless PostgreSQL databases.

### Authentication & recovery (`/api/v1/auth`)

- `POST /api/v1/auth/signup` — register an account (`email`, `password`, optional `name`).
- `POST /api/v1/auth/login` — authenticate with `email` and `password` (`403` when email verification is enabled and pending).
- `GET /api/v1/auth/session` — return the active user and session (`401` when signed out).
- `POST /api/v1/auth/logout` — revoke the active session and clear the cookie.
- `GET /api/v1/auth/verify/{token}` — verify a single-use email verification token and sign the user in (proxied as `POST /api/v1/auth/verify` from the frontend).
- `POST /api/v1/auth/resend-verification` — resend a verification link (`60s` per-address cooldown, anti-enumeration `200`).
- `POST /api/v1/auth/forgot-password` — send a password reset link (`60s` per-address cooldown, anti-enumeration `200`).
- `POST /api/v1/auth/reset` — reset password with a single-use token and revoke all existing sessions (proxied as `POST /api/v1/auth/reset-password` from the frontend).

### Protected endpoints (require signed session cookie)

- **Account:** `GET /api/v1/account`, `PATCH /api/v1/account/profile`, `DELETE /api/v1/account`.
- **Instagram & YouTube imports:** `POST /api/v1/imports/instagram`, `POST /api/v1/imports/youtube`, `GET /api/v1/imports/status`, `GET /api/v1/imports/{id}`.
- **X bookmark sync:** `GET /api/v1/integrations/x/status`, `POST /api/v1/integrations/x/connect`, `GET /api/v1/integrations/x/callback`, `POST /api/v1/integrations/x/sync`, `DELETE /api/v1/integrations/x/disconnect`.
- **Collections & organization (`?platform=instagram|x`):**
  - `GET /api/v1/items`, `POST /api/v1/items/ai-search`
  - `GET /api/v1/collections`, `POST /api/v1/collections`
  - `PATCH /api/v1/collections/{id}`, `DELETE /api/v1/collections/{id}`
  - `GET /api/v1/collections/{id}/items`, `POST /api/v1/collections/{id}/items`
  - `DELETE /api/v1/collections/{id}/items/{item_id}`, `POST /api/v1/items/{item_id}/move`

See the [backend README](./backend/README.md), [Postman walkthrough](./docs/postman.md), and [frontend integration guide](./docs/frontend-integration.md) for full details.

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

## Platform architecture

Each social platform owns its API adapter, response mapping, and post renderer. To add a platform, register it in `frontend/app/platforms/platform-registry.ts`, add its API adapter under `frontend/app/lib/platforms/`, and implement its renderer under `frontend/app/components/platforms/`. See the [frontend README](./frontend/README.md) for details.
