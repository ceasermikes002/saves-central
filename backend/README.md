# Saves Central backend

Rust/Axum REST API backed by PostgreSQL (`sqlx`) and [`rs-auth`](https://rs-auth.com/). Handles multi-user authentication, Resend transactional emails, account management, Instagram JSON export imports, X OAuth 2.0 PKCE bookmark sync, and multi-platform collection organization.

## Configuration

Copy `.env.example` to `.env` for shared credentials, and use `.env.development.local` (gitignored) for personal local overrides. At startup, the backend loads `.env` files in precedence order without overwriting process environment variables:

- **Development** (`cargo run` debug builds or `APP_ENV=development`): `.env.development.local` > `.env.local` > `.env.development` > `.env`. The tracked `.env.development` sets local dev defaults (`PORT=8080`, `AUTH_COOKIE_SECURE=false`, `FRONTEND_URL=http://localhost:3000`, `X_REDIRECT_URI=http://localhost:3000/api/v1/integrations/x/callback`).
- **Production** (`cargo build --release` or `APP_ENV=production`): `.env.production.local` > `.env.local` > `.env.production` > `.env` (`.env.development*` is ignored).

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_ENV` | No | `development` (debug) / `production` (release) | Controls `.env` file layering and cookie/origin defaults |
| `DATABASE_URL` | Yes | — | PostgreSQL connection URL (Neon `-pooler` endpoints are detected automatically) |
| `DATABASE_URL_UNPOOLED` | No | Derived from `DATABASE_URL` on Neon `-pooler` hosts | Direct (non-pooled) PostgreSQL URL used for startup migrations |
| `AUTH_SECRET` | Yes | — | Random secret (>= 32 bytes) for cookie signing and X OAuth token encryption (AES-256-GCM) |
| `PORT` | No | `8080` | HTTP listen port |
| `AUTH_COOKIE_SECURE` | No | `false` (dev) / `true` (prod) | Require HTTPS cookies; keep `true` behind HTTPS in production |
| `FRONTEND_URL` | In prod (`AUTH_COOKIE_SECURE=true`) | `http://localhost:3000` (local dev only) | Public frontend HTTPS origin used for verification/reset email links and post-OAuth redirects |
| `RESEND_API_KEY` | No | — | Resend API key for verification & password-reset emails (falls back to dev log sender when unset) |
| `RESEND_FROM_EMAIL` | No | `Saves Central <onboarding@resend.dev>` | Verified sender address used with Resend |
| `AUTH_REQUIRE_EMAIL_VERIFICATION` | No | `true` if `RESEND_API_KEY` is set, else `false` | Require email verification before login and disable auto-sign-in on signup |
| `X_CLIENT_ID` / `X_CLIENT_SECRET` | No | — | X Developer Portal OAuth 2.0 PKCE credentials (enables X sync endpoints & background worker) |
| `X_REDIRECT_URI` | No | `{FRONTEND_URL}/api/v1/integrations/x/callback` | Registered OAuth callback URI |
| `X_AUTO_SYNC_INTERVAL_DAYS` | No | `14` | Days between automated background X bookmark syncs |
| `X_MANUAL_SYNC_COOLDOWN_HOURS` | No | `24` | Minimum hours between manual user-triggered X syncs |
| `X_WORKER_POLL_SECONDS` | No | `21600` (6 hours) | Background X sync worker scan interval in seconds |
| `GEMINI_API_KEY` | No | — | Gemini API key for context-aware AI search (`POST /api/v1/items/ai-search`) |
| `GEMINI_MODEL` | No | `gemini-helium` | Gemini model used for AI search via the Interactions API (falls back to `gemini-3.5-flash-lite` on timeout/503) |
| `MAX_IMPORT_BODY_BYTES` | No | `52428800` (50 MB) | Combined multipart upload body limit |
| `RUST_LOG` | No | `backend=info,sqlx=warn` | Structured log filter (written to `stderr`) |

## Run

Migrations in `migrations/` (`0001`–`0004`) are applied automatically on startup:

```sh
cargo run
```

## Code structure

| Path | Responsibility |
| --- | --- |
| `src/main.rs` | Bootstrap: config loading, Postgres pool & migrations, X background sync worker, and server startup |
| `src/error.rs` | Shared `ApiError` type, conversions from domain/repository errors, and JSON HTTP responses |
| `src/routes/` | Axum router assembly (`mod.rs`), `/health`, and handlers split by area (`account.rs`, `collections.rs`, `imports.rs`, `x.rs`) |
| `src/auth.rs`, `src/account.rs`, `src/email.rs` | `rs-auth` setup, Resend/log email delivery, account profile & deletion logic |
| `src/config.rs`, `src/db.rs`, `src/logging.rs` | Environment validation, pooled/direct PostgreSQL helpers, and structured logging |
| `src/platforms/`, `src/repositories/`, `src/domain/` | Platform parsers/importers (`instagram`, `x`, `tiktok` placeholder) and SQL repositories |
| `src/postgres_integration_tests/` | Isolated-schema live PostgreSQL integration tests (`collections`, `auth_email`, `account`) |

## Deployment

`Dockerfile` (multi-stage `cargo-chef` build) and `fly.toml` configure Fly.io deployment on port `8080` with `GET /health` liveness checks and auto-stop/auto-start machines. Startup migrations automatically bypass Neon `-pooler` endpoints via `DATABASE_URL_UNPOOLED` (or auto-derived direct hostnames).

## API reference

### Health

- `GET /health` — lightweight liveness probe returning `{ "status": "ok" }` without querying PostgreSQL (so serverless databases can scale to zero).

### Authentication & recovery (`/api/v1/auth`)

- `POST /api/v1/auth/signup` — create a user (`{ "email", "password", "name?" }`). Sends a verification email when verification is enabled; otherwise signs the user in immediately.
- `POST /api/v1/auth/login` — sign in (`{ "email", "password" }`) and set the signed `rs_auth_session` cookie. Returns `403` (`email not verified`) when verification is required and pending.
- `GET /api/v1/auth/session` — return the active user and session (`401` when unauthenticated).
- `POST /api/v1/auth/logout` — revoke the current session and clear the session cookie.
- `GET /api/v1/auth/verify/{token}` — consume a single-use email verification token, mark the email verified, and issue a session cookie.
- `POST /api/v1/auth/resend-verification` — re-issue and email a verification link (`{ "email" }`). Enforces a 60 s per-email cooldown (`429` + `Retry-After`), returns generic `200` for unknown/already-verified emails, and rolls back the token if delivery fails.
- `POST /api/v1/auth/forgot-password` — issue and email a 1-hour password reset link (`{ "email" }`) with the same 60 s cooldown, anti-enumeration `200`, and failure rollback.
- `POST /api/v1/auth/reset` — reset password (`{ "token", "password" }`, min 8 chars) and revoke all existing user sessions.

### Account (`/api/v1/account`, auth required)

- `GET /api/v1/account` — return account profile, `has_password`, and per-platform library stats (`instagram_items`, `instagram_collections`, `x_items`, `x_collections`, `x_connected`, `x_username`).
- `PATCH /api/v1/account/profile` — update display name (`{ "name": "Alex" | null }`, max 80 chars).
- `DELETE /api/v1/account` — permanently delete the account and cascade-delete all library data (`{ "confirmation": "DELETE", "password": "..." }`), clearing the session cookie.

### Instagram, YouTube & Pinterest imports (`/api/v1/imports`, auth required)

- `POST /api/v1/imports/instagram` — accepts `multipart/form-data` containing `saved_posts` and `saved_collections` JSON files. Runs transactionally, repairs recognizable Latin-1/Windows-1252 mojibake in normalized captions while keeping original export records in `raw_data`, and reports collection-only discrepancies.
- `POST /api/v1/imports/youtube` — accepts `multipart/form-data` containing one or more Google Takeout CSV files (`files` field: optional `playlists.csv` plus `*-videos.csv` files such as `Watch later-videos.csv`). Deduplicates videos across playlists, enriches missing titles/channels via YouTube oEmbed, and persists playlists transactionally while preserving manual collections.
- `POST /api/v1/imports/pinterest` — accepts `multipart/form-data` containing one or more Pinterest privacy archive HTML files (`files` field: `0001.html`, `0002.html`, … from `pinterest/pins/`). Strips `Ip Address` fields, builds deterministic `i.pinimg.com` image URLs, preserves secret/unavailable flags, and persists boards transactionally while preserving manual collections.
- `GET /api/v1/imports/status?platform=instagram|youtube|pinterest|tiktok` — returns the most recent completed manual upload timestamp and counts for freshness cues.
- `GET /api/v1/imports/{id}` — retrieve the status, counts, and discrepancies of an import batch owned by the signed-in user.

### X bookmark sync (`/api/v1/integrations/x`, auth required)

- `GET /api/v1/integrations/x/status` — return whether X OAuth is configured, connection state, X handle, last sync status, next auto-sync time, and manual cooldown availability.
- `POST /api/v1/integrations/x/connect` — generate a PKCE state/verifier pair and return `{ "authorize_url" }`.
- `GET /api/v1/integrations/x/callback` — exchange the OAuth code for encrypted tokens, trigger initial bookmark sync, and redirect back to `{FRONTEND_URL}/library?view=x&x_connected=1` (or `{FRONTEND_URL}/library?view=import&platform=x&x_error=...` on error).
- `POST /api/v1/integrations/x/sync` — trigger a manual sync (`429` during the 24 h cooldown; `401` if tokens require re-authorization).
- `DELETE /api/v1/integrations/x/disconnect` — revoke/clear stored X tokens while preserving already-imported bookmarks.

### Collections & organization (`/api/v1/collections`, `/api/v1/items`, auth required)

All collection endpoints accept an optional `?platform=instagram|x` query parameter (defaults to `instagram`).

- `GET /api/v1/collections` — list collections with `item_count`, `imported_item_count`, `manual_item_count`, and `source` (`import`, `manual`, or `virtual`). The synthetic `Other` category (`id: "other"`) is included only when unassigned items exist.
- `GET /api/v1/collections/{id}/items` — browse items with `page` (default `1`), `per_page` (default `20`, max `100`), `cursor` (keyset cursor from `pagination.next_cursor`), `source` (`import` or `manual`), and `q` (case-insensitive search across caption, title, owner, and hashtags).
- `POST /api/v1/collections` — create a manual collection (`{ "name" }`). Rejects emojis, reserved names (`other`, `uncategorized`, `unassigned`), and exact/near-duplicate names.
- `PATCH /api/v1/collections/{id}` — rename a manual collection (`403` for imported/synced collections or `other`).
- `DELETE /api/v1/collections/{id}` — delete a manual collection; items with no remaining collection return to `Other`.
- `POST /api/v1/collections/{id}/items` — atomically move unassigned (`Other`) items (`{ "item_ids": ["..."] }`) into a collection.
- `DELETE /api/v1/collections/{id}/items/{item_id}` — undo a manual move, returning the item to `Other` (`403` for imported memberships).
- `POST /api/v1/items/{item_id}/move` — move a manually assigned item between collections (`{ "from_collection_id", "to_collection_id" }`).
- `GET /api/v1/items` — list and search saved items across all platforms (`?platform`, `?q`, `?page`, `?per_page`, `?cursor`), including live per-platform counts and `ai_search_enabled`.
- `POST /api/v1/items/ai-search` — natural-language, context-aware AI search over the signed-in user's saves (`{ "query", "platform?" }`) powered by Gemini (`GEMINI_API_KEY`), returning a grounded `answer` and ranked `matches` with per-save `reason` strings.

## Tests

Run unit tests (parsers, PKCE/AES crypto, email templates, mock HTTP clients, validation):

```sh
cargo test
```

Run live PostgreSQL integration tests (each runs in an isolated temporary schema and cleans itself up):

```sh
cargo test -- --ignored
```
