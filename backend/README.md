# Saves Central backend

Rust/Axum REST API backed by PostgreSQL (`sqlx`) and [`rs-auth`](https://rs-auth.com/). Handles multi-user authentication (web cookies + mobile Bearer tokens), Resend transactional emails, account management, archive imports (Instagram, YouTube Takeout CSV, Pinterest, TikTok), YouTube Data API v3 playlist auto-sync, OAuth 2.0 sync (X & Pinterest), multi-platform collection organization, Gemini AI search, and multi-provider subscription billing (Polar + RevenueCat).

## Configuration

Copy `.env.example` to `.env` for shared credentials, and use `.env.development.local` (gitignored) for personal local overrides. At startup, the backend loads `.env` files in precedence order without overwriting process environment variables:

- **Development** (`cargo run` debug builds or `APP_ENV=development`): `.env.development.local` > `.env.local` > `.env.development` > `.env`. The tracked `.env.development` sets local dev defaults (`PORT=8080`, `AUTH_COOKIE_SECURE=false`, `FRONTEND_URL=http://localhost:3000`, `X_REDIRECT_URI=http://localhost:3000/api/v1/integrations/x/callback`).
- **Production** (`cargo build --release` or `APP_ENV=production`): `.env.production.local` > `.env.local` > `.env.production` > `.env` (`.env.development*` is ignored).

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_ENV` | No | `development` (debug) / `production` (release) | Controls `.env` file layering and cookie/origin defaults |
| `DATABASE_URL` | Yes | — | PostgreSQL connection URL (Neon `-pooler` endpoints are detected automatically) |
| `DATABASE_URL_UNPOOLED` | No | Derived from `DATABASE_URL` on Neon `-pooler` hosts | Direct (non-pooled) PostgreSQL URL used for startup migrations |
| `AUTH_SECRET` | Yes | — | Random secret (>= 32 bytes) for cookie signing and OAuth token encryption (AES-256-GCM) |
| `PORT` | No | `8080` | HTTP listen port |
| `AUTH_COOKIE_SECURE` | No | `false` (dev) / `true` (prod) | Require HTTPS cookies; keep `true` behind HTTPS in production |
| `FRONTEND_URL` | In prod (`AUTH_COOKIE_SECURE=true`) | `http://localhost:3000` (local dev only) | Public frontend HTTPS origin used for verification/reset email links, OAuth redirects, and billing return URLs |
| `RESEND_API_KEY` | No | — | Resend API key for verification & password-reset emails (falls back to dev log sender when unset) |
| `RESEND_FROM_EMAIL` | No | `Saves Central <onboarding@resend.dev>` | Verified sender address used with Resend |
| `AUTH_REQUIRE_EMAIL_VERIFICATION` | No | `true` if `RESEND_API_KEY` is set, else `false` | Require email verification before login and disable auto-sign-in on signup |
| `X_CLIENT_ID` / `X_CLIENT_SECRET` | No | — | X Developer Portal OAuth 2.0 PKCE credentials (enables X sync endpoints & background worker) |
| `X_REDIRECT_URI` | No | `{FRONTEND_URL}/api/v1/integrations/x/callback` | Registered X OAuth callback URI |
| `X_AUTO_SYNC_INTERVAL_DAYS` | No | `14` | Days between automated background X bookmark syncs |
| `X_MANUAL_SYNC_COOLDOWN_HOURS` | No | `24` | Minimum hours between manual user-triggered X syncs |
| `X_WORKER_POLL_SECONDS` | No | `21600` (6 hours) | Background X sync worker scan interval in seconds |
| `YOUTUBE_API_KEY` | No | — | Google Cloud YouTube Data API v3 key (enables automatic syncing of linked public/unlisted YouTube playlists without Google OAuth) |
| `PINTEREST_CLIENT_ID` / `PINTEREST_CLIENT_SECRET` | No | — | Pinterest API v5 OAuth 2.0 credentials (enables Pinterest OAuth sync & background worker) |
| `PINTEREST_REDIRECT_URI` | No | `{FRONTEND_URL}/api/v1/integrations/pinterest/callback` | Registered Pinterest OAuth callback URI |
| `PINTEREST_USE_SANDBOX` | No | `false` | Set `true` to target `https://api-sandbox.pinterest.com` during Trial access |
| `GEMINI_API_KEY` | No | — | Gemini API key for context-aware AI search (`POST /api/v1/items/ai-search`) |
| `GEMINI_MODEL` | No | `gemini-helium` | Gemini model used for AI search via the Interactions API (falls back to `gemini-3.5-flash-lite` on timeout/503) |
| `BILLING_FREE_AI_SEARCH_LIMIT` | No | `10` | Monthly Gemini AI search cap for Free accounts |
| `BILLING_PRO_AI_SEARCH_LIMIT` | No | `200` | Monthly Gemini AI search cap for Pro accounts |
| `BILLING_FREE_MANUAL_COLLECTION_LIMIT` | No | `5` | Maximum manual collections for Free accounts (Pro is unlimited) |
| `POLAR_ACCESS_TOKEN` | No | — | Polar API bearer token (must be paired with `POLAR_PRODUCT_ID` to enable web checkout & portal) |
| `POLAR_PRODUCT_ID` | No | — | Polar Product ID for Saves Central Pro ($9/month) |
| `POLAR_WEBHOOK_SECRET` | No | — | Standard Webhooks signing secret for `POST /api/v1/webhooks/polar` |
| `POLAR_EARLY_ADOPTER_DISCOUNT_ID` | No | — | Optional Polar 100%-off discount ID attached to early-adopter web checkouts |
| `POLAR_USE_SANDBOX` | No | `false` | Set `true` to target `https://sandbox-api.polar.sh` |
| `POLAR_API_BASE_URL` | No | `https://api.polar.sh` (or sandbox URL) | Override Polar REST API base URL |
| `REVENUECAT_API_KEY` | No | — | RevenueCat REST API key for server-side subscriber reconciliation (`POST /api/v1/billing/sync`) |
| `REVENUECAT_WEBHOOK_AUTH_HEADER` | No | — | Shared `Authorization` header secret verified on `POST /api/v1/webhooks/revenuecat` |
| `REVENUECAT_WEBHOOK_SIGNING_SECRET` | No | — | Optional HMAC signing secret verified on `POST /api/v1/webhooks/revenuecat` |
| `REVENUECAT_ENTITLEMENT_ID` | No | `pro` | RevenueCat entitlement identifier that maps to Saves Central Pro |
| `REVENUECAT_API_BASE_URL` | No | `https://api.revenuecat.com` | Override RevenueCat REST API base URL |
| `MAX_IMPORT_BODY_BYTES` | No | `52428800` (50 MB) | Combined multipart upload body limit |
| `RUST_LOG` | No | `backend=info,sqlx=warn` | Structured log filter (written to `stderr`) |

## Run

Migrations in `migrations/` (`0001`–`0011`, including `0011_billing.sql`) are applied automatically on startup:

```sh
cargo run
```

## Code structure

| Path | Responsibility |
| --- | --- |
| `src/main.rs` | Bootstrap: config loading, Postgres pool & migrations, X/YouTube/Pinterest background sync workers, and server startup |
| `src/error.rs` | Shared `ApiError` type, structured billing/quota error codes, and JSON HTTP responses |
| `src/billing/` | Multi-provider billing domain (`mod.rs` — `BillingService`, quota checks, webhook deduplication; `provider.rs` — `BillingCheckoutProvider` & `BillingSyncProvider` traits; `polar.rs` — Polar REST & Standard Webhooks; `revenuecat.rs` — RevenueCat REST & webhook verification) |
| `src/routes/` | Axum router assembly (`mod.rs`), `/health`, and handlers split by area (`account.rs`, `billing.rs`, `collections.rs`, `imports.rs`, `items.rs`, `pinterest.rs`, `x.rs`, `youtube.rs`) |
| `src/auth.rs`, `src/account.rs`, `src/email.rs` | `rs-auth` setup (web cookies + `/api/v1/auth/mobile` Bearer auth), Resend/log email delivery, account profile & deletion logic |
| `src/config.rs`, `src/db.rs`, `src/logging.rs` | Environment validation, pooled/direct PostgreSQL helpers, and structured logging |
| `src/platforms/`, `src/repositories/`, `src/domain/` | Platform parsers/importers (`instagram`, `x`, `youtube`, `pinterest`, `tiktok`) and SQL repositories |
| `src/postgres_integration_tests/` | Isolated-schema live PostgreSQL integration tests (`collections`, `auth_email`, `account`, `billing`) |

## Billing architecture (`0011_billing.sql` & `src/billing/`)

- **Schema (`migrations/0011_billing.sql`):**
  - `billing_customers` — maps `(user_id, provider)` to external Polar/RevenueCat customer IDs.
  - `billing_subscriptions` — canonical subscription records across `polar`, `apple`, `google`, and `early_adopter` with plan, status, billing period, cancellation flags, and discount end dates.
  - `billing_usage_monthly` — atomic monthly usage counters keyed by `(user_id, period_ym, metric)` (e.g. `ai_search`).
  - `billing_webhook_events` — idempotency table keyed by `(provider, event_id)` to prevent duplicate webhook processing.
  - **Early adopter backfill:** automatically inserts a 1-year 100%-discount `early_adopter` Pro row for every pre-existing row in `users`.
- **Provider abstraction (`src/billing/provider.rs`):** `BillingCheckoutProvider` (implemented by Polar for hosted checkout, Customer Portal, and revocation on account deletion) and `BillingSyncProvider` (implemented by Polar & RevenueCat for on-demand reconciliation) keep `BillingService` independent of vendor JSON schemas.
- **Webhook verification:**
  - `POST /api/v1/webhooks/polar` verifies Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature` HMAC-SHA256) with replay-window enforcement and deduplicates via `billing_webhook_events`.
  - `POST /api/v1/webhooks/revenuecat` verifies `REVENUECAT_WEBHOOK_AUTH_HEADER` and/or HMAC signature (`REVENUECAT_WEBHOOK_SIGNING_SECRET`) using constant-time comparisons and deduplicates via `billing_webhook_events`.
- **Quota & feature enforcement:**
  - **Gemini AI Search (`POST /api/v1/items/ai-search`):** atomically reserves/increments monthly usage (`10/mo` Free, `200/mo` Pro), returning `402` (`code: "ai_search_limit_reached"`) on Free or `429` on Pro when exhausted, and rolling back the increment on upstream Gemini failures.
  - **Manual collections (`POST /api/v1/collections`):** enforces `5` manual collections max on Free (`402` with `code: "manual_collection_limit_reached"`); imported/synced collections never count toward this cap.
  - **Mobile share intake (`POST /api/v1/items`):** requires Pro (`mobile_share_enabled`), returning `402` (`code: "pro_required"`, `feature: "mobile_share"`) on Free accounts.
  - **Double-billing guard:** `POST /api/v1/billing/checkout` returns `409` (`code: "managed_on_other_platform"` or `"already_subscribed"`) if the user already has an active Apple/Google/Polar Pro subscription.

## Deployment

`Dockerfile` (multi-stage `cargo-chef` build) and `fly.toml` configure Fly.io deployment on port `8080` with `GET /health` liveness checks and auto-stop/auto-start machines. Startup migrations automatically bypass Neon `-pooler` endpoints via `DATABASE_URL_UNPOOLED` (or auto-derived direct hostnames).

## API reference

### Health & Public Webhooks

- `GET /health` — lightweight liveness probe returning `{ "status": "ok" }` without querying PostgreSQL (so serverless databases can scale to zero).
- `POST /api/v1/webhooks/polar` — public Polar Standard Webhooks endpoint (`202 Accepted` on success).
- `POST /api/v1/webhooks/revenuecat` — public RevenueCat webhook endpoint (`200 OK` on success).

### Authentication & recovery (`/api/v1/auth`)

- `POST /api/v1/auth/signup` — create a user (`{ "email", "password", "name?" }`). Sends a verification email when verification is enabled; otherwise signs the user in immediately.
- `POST /api/v1/auth/login` — sign in (`{ "email", "password" }`) and set the signed `rs_auth_session` cookie. Returns `403` (`email not verified`) when verification is required and pending.
- `GET /api/v1/auth/session` — return the active user and session (`401` when unauthenticated).
- `POST /api/v1/auth/logout` — revoke the current session and clear the session cookie.
- `GET /api/v1/auth/verify/{token}` — consume a single-use email verification token, mark the email verified, and issue a session cookie.
- `POST /api/v1/auth/resend-verification` — re-issue and email a verification link (`{ "email" }`). Enforces a 60 s per-email cooldown (`429` + `Retry-After`), returns generic `200` for unknown/already-verified emails, and rolls back the token if delivery fails.
- `POST /api/v1/auth/forgot-password` — issue and email a 1-hour password reset link (`{ "email" }`) with the same 60 s cooldown, anti-enumeration `200`, and failure rollback.
- `POST /api/v1/auth/reset` — reset password (`{ "token", "password" }`, min 8 chars) and revoke all existing user sessions.
- `/api/v1/auth/mobile/*` — Bearer-token authentication endpoints used by the React Native client.

### Account (`/api/v1/account`, auth required)

- `GET /api/v1/account` — return account profile, `has_password`, and per-platform library stats (`instagram`, `x`, `youtube`, `pinterest`, `tiktok`).
- `PATCH /api/v1/account/profile` — update display name (`max 80 chars`) and/or avatar configuration.
- `DELETE /api/v1/account` — revokes any active Polar subscription, permanently deletes the account and cascade-deletes all library/billing data (`{ "confirmation": "DELETE", "password": "..." }`), and clears the session cookie.

### Billing (`/api/v1/billing`, auth required)

- `GET /api/v1/billing/status` — return current `plan` (`free` | `pro`), `is_pro`, monthly price metadata, active `subscription` summary, `entitlements` (AI search usage/limit/reset date, manual collection usage/limit, `mobile_share_enabled`, `mcp_enabled`, `x_oauth_enabled`), and provider availability flags.
- `POST /api/v1/billing/checkout` — create a Polar hosted checkout session (`{ "success_url?", "return_url?" }`) returning `{ "checkout_id", "checkout_url", "provider" }`. Returns `409` if already subscribed or managed on iOS/Android.
- `POST /api/v1/billing/portal` — create a pre-authenticated Polar Customer Portal URL returning `{ "portal_url", "provider" }`.
- `POST /api/v1/billing/sync` — reconcile subscription status directly with Polar and/or RevenueCat (`{ "provider"?: "polar" | "revenuecat" }`) and return the updated `BillingStatusResponse`.

### Archive imports (`/api/v1/imports`, auth required)

- `POST /api/v1/imports/instagram` — accepts `multipart/form-data` containing `saved_posts` and `saved_collections` JSON files. Runs transactionally, repairs recognizable Latin-1/Windows-1252 mojibake in normalized captions while keeping original export records in `raw_data`, and reports collection-only discrepancies.
- `POST /api/v1/imports/youtube` — accepts `multipart/form-data` containing one or more Google Takeout CSV files (`files` field: optional `playlists.csv` plus `*-videos.csv` files such as `Watch later-videos.csv`). Optional secondary import path ideal for private Watch Later backlogs: deduplicates videos across playlists and linked playlists, enriches missing titles/channels via YouTube oEmbed, and persists playlists transactionally while preserving manual collections.
- `POST /api/v1/imports/pinterest` — accepts `multipart/form-data` containing one or more Pinterest privacy archive HTML files (`files` field: `0001.html`, `0002.html`, … from `pinterest/pins/`). Strips `Ip Address` fields, builds deterministic `i.pinimg.com` image URLs, preserves secret/unavailable flags, and persists boards transactionally while preserving manual collections.
- `POST /api/v1/imports/tiktok` — accepts `multipart/form-data` containing `user_data_tiktok.json`. Imports Favorite Videos and Favorite Collection names transactionally.
- `GET /api/v1/imports/status?platform=instagram|youtube|pinterest|tiktok` — returns the most recent completed manual upload timestamp and counts for freshness cues.
- `GET /api/v1/imports/{id}` — retrieve the status, counts, and discrepancies of an import batch owned by the signed-in user.

### YouTube playlist auto-sync (`/api/v1/integrations/youtube/*`, auth required)

- `GET/POST/DELETE /api/v1/integrations/youtube/*` — list, link, manually sync, and unlink public or unlisted YouTube playlist URLs via Google's YouTube Data API v3 (`YOUTUBE_API_KEY`, no Google OAuth required). Pulls full video titles, channel names, descriptions, hashtags, and thumbnails automatically, refreshes linked playlists in the background every 7 days, enforces a 1-hour manual refresh cooldown, and allows unlimited linked playlists on Free and Pro.

### X & Pinterest OAuth sync (`/api/v1/integrations/{x,pinterest}`, auth required except callbacks)

- `GET /api/v1/integrations/x/status`, `POST /connect`, `GET /callback`, `POST /sync`, `DELETE /disconnect` — X OAuth 2.0 PKCE bookmark sync with 14-day auto-refresh and 24-hour manual cooldown.
- `GET /api/v1/integrations/pinterest/status`, `POST /connect`, `GET /callback`, `POST /sync`, `DELETE /disconnect` — Pinterest API v5 OAuth 2.0 board & pin sync.

### Collections & organization (`/api/v1/collections`, `/api/v1/items`, auth required)

All collection endpoints accept an optional `?platform=instagram|x|youtube|pinterest|tiktok` query parameter (defaults to `instagram`).

- `GET /api/v1/collections` — list collections with `item_count`, `imported_item_count`, `manual_item_count`, and `source` (`import`, `manual`, or `virtual`). The synthetic `Other` category (`id: "other"`) is included only when unassigned items exist.
- `GET /api/v1/collections/{id}/items` — browse items with `page` (default `1`), `per_page` (default `20`, max `100`), `cursor` (keyset cursor from `pagination.next_cursor`), `source` (`import` or `manual`), and `q` (case- and accent-insensitive search across caption, title, owner, and hashtags).
- `POST /api/v1/collections` — create a manual collection (`{ "name" }`). Rejects emojis, reserved names (`other`, `uncategorized`, `unassigned`), exact/near-duplicate names, and enforces the Free plan limit (`5`).
- `PATCH /api/v1/collections/{id}` — rename a manual collection (`403` for imported/synced collections or `other`).
- `DELETE /api/v1/collections/{id}` — delete a manual collection; items with no remaining collection return to `Other`.
- `POST /api/v1/collections/{id}/items` — atomically move unassigned (`Other`) items (`{ "item_ids": ["..."] }`) into a collection.
- `DELETE /api/v1/collections/{id}/items/{item_id}` — undo a manual move, returning the item to `Other` (`403` for imported memberships).
- `POST /api/v1/items/{item_id}/move` — move a manually assigned item between collections (`{ "from_collection_id", "to_collection_id" }`).
- `GET /api/v1/items` — list and search saved items across all platforms (`?platform`, `?q`, `?page`, `?per_page`, `?cursor`), including live per-platform counts and `ai_search_enabled`.
- `POST /api/v1/items` — save an individual URL directly (used by Mobile Share Sheet; Pro-gated).
- `POST /api/v1/items/ai-search` — natural-language, context-aware AI search over the signed-in user's saves (`{ "query", "platform?" }`) powered by Gemini (`GEMINI_API_KEY`), returning a grounded `answer`, ranked `matches`, and updated monthly AI quota counters.

## Tests

Run unit tests (parsers, PKCE/AES crypto, email templates, billing provider/webhook verification, validation):

```sh
cargo test
```

Run live PostgreSQL integration tests (each runs in an isolated temporary schema and cleans itself up):

```sh
cargo test -- --ignored
```
