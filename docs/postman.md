# Test the Saves Central API with Postman

All library, account, import, and integration endpoints require an authenticated
`rs_auth_session` cookie. Postman stores cookies per host automatically once you
sign up, verify, or sign in.

## 1. Start the backend

Run the backend from the `backend` directory:

```sh
cargo run
```

The service reads `PORT` from `backend/.env` (default `3000`; `8080` is
recommended alongside Next.js on `3000`). The examples below assume
`http://localhost:8080` and `AUTH_COOKIE_SECURE=false` in `backend/.env` for
local HTTP testing.

Confirm startup logs include `Connected to PostgreSQL database` and
`Saves Central backend listening` before sending requests. You can also send
**GET** `http://localhost:8080/health` (no cookie required) to verify the server
is up without querying PostgreSQL.

## 2. Authenticate & recover accounts

### Sign up

Send **POST** `http://localhost:8080/api/v1/auth/signup` with JSON body:

```json
{
  "email": "you@example.com",
  "password": "password123",
  "name": "Alex"
}
```

- When `RESEND_API_KEY` is configured (or `AUTH_REQUIRE_EMAIL_VERIFICATION=true`),
  signup returns `201 Created` without a session cookie and sends a verification
  link (`GET /api/v1/auth/verify/{token}`).
- When email verification is disabled locally, signup sets the `rs_auth_session`
  cookie immediately.

### Verify email & resend verification

- Verify a token from your email (or backend dev log):
  **GET** `http://localhost:8080/api/v1/auth/verify/{token}` → `200 OK` and sets
  the `rs_auth_session` cookie.
- Resend a verification link (60 s per-address cooldown):
  **POST** `http://localhost:8080/api/v1/auth/resend-verification`

  ```json
  { "email": "you@example.com" }
  ```

### Sign in, inspect session, and sign out

- **POST** `http://localhost:8080/api/v1/auth/login` with
  `{ "email": "you@example.com", "password": "password123" }` → sets
  `rs_auth_session` (`403 Forbidden` if email verification is still pending).
- **GET** `http://localhost:8080/api/v1/auth/session` → returns the active user
  and session (`401` when signed out).
- **POST** `http://localhost:8080/api/v1/auth/logout` → revokes the session and
  clears the cookie.

### Forgot & reset password

1. Request a reset link (60 s cooldown):
   **POST** `http://localhost:8080/api/v1/auth/forgot-password`

   ```json
   { "email": "you@example.com" }
   ```

2. Consume the single-use token from the email (revokes all existing sessions):
   **POST** `http://localhost:8080/api/v1/auth/reset`

   ```json
   {
     "token": "reset-token-from-email",
     "password": "new-secure-password"
   }
   ```

## 3. Account profile & deletion

- **GET** `http://localhost:8080/api/v1/account` — returns profile metadata,
  `has_password`, and per-platform item/collection counts.
- **PATCH** `http://localhost:8080/api/v1/account/profile` — update display name
  (`{ "name": "Alex Rivera" }`, or `null` to clear).
- **DELETE** `http://localhost:8080/api/v1/account` — permanently deletes the
  account and all saved data:

  ```json
  {
    "confirmation": "DELETE",
    "password": "password123"
  }
  ```

## 4. Import Instagram data

1. Create a **POST** request to
   `http://localhost:8080/api/v1/imports/instagram`.
2. Select **Body** → **form-data**.
3. Add two **File** rows (do not manually set a `Content-Type` header):

   | Key | Value |
   | --- | --- |
   | `saved_posts` | Instagram `saved_posts.json` export file |
   | `saved_collections` | Instagram `saved_collections.json` export file |

4. Send the request. On success (`200 OK`):

```json
{
  "id": "import-batch-uuid",
  "platform": "instagram",
  "status": "completed",
  "total_items": 370,
  "total_collections": 6,
  "imported_items": 370,
  "imported_collections": 6,
  "discrepancies": [],
  "error_message": null,
  "started_at": "2026-12-06T22:00:00Z",
  "completed_at": "2026-12-06T22:00:01Z"
}
```

Retrieve a batch result later with **GET**
`http://localhost:8080/api/v1/imports/{id}` (`404 Not Found` for unknown or
other users' IDs).

## 5. X (Twitter) bookmark sync

Requires `X_CLIENT_ID` and `X_CLIENT_SECRET` in `backend/.env`:

- **GET** `http://localhost:8080/api/v1/integrations/x/status` — check
  configuration, connection status, handle, last sync, and next auto-sync /
  manual cooldown times.
- **POST** `http://localhost:8080/api/v1/integrations/x/connect` — returns
  `{ "authorize_url": "https://x.com/i/oauth2/authorize?..." }` (open in a
  browser while signed in to complete the OAuth 2.0 PKCE callback).
- **POST** `http://localhost:8080/api/v1/integrations/x/sync` — trigger an
  on-demand bookmark refresh (`429 Too Many Requests` within the 24 h manual
  cooldown).
- **DELETE** `http://localhost:8080/api/v1/integrations/x/disconnect` —
  disconnect X and clear stored tokens while keeping already-imported bookmarks.

## 6. Browse & organize collections

All collection endpoints support `?platform=instagram` (default) or
`?platform=x`.

### List collections and items

- **GET** `http://localhost:8080/api/v1/collections?platform=instagram`
  Lists collections with `item_count`, `imported_item_count`,
  `manual_item_count`, and `source` (`import`, `manual`, or `virtual` for
  `other`).
- **GET**
  `http://localhost:8080/api/v1/collections/{id}/items?platform=instagram&page=1&per_page=20`
  Use `id=other` for unassigned posts. Optional query params: `cursor`,
  `source=import|manual`, and `q` (search). `per_page` is capped at `100`.

### Manage manual collections & `Other` saves

- **POST** `http://localhost:8080/api/v1/collections?platform=instagram` with
  `{ "name": "Design refs" }` → `201 Created` (`400` for emojis/reserved names;
  `409` for exact or near-duplicate names).
- **PATCH** `http://localhost:8080/api/v1/collections/{id}` with
  `{ "name": "Renamed" }` (`403` for imported collections or `other`).
- **DELETE** `http://localhost:8080/api/v1/collections/{id}` (`403` for imported
  collections or `other`; items without another collection return to `other`).
- **POST** `http://localhost:8080/api/v1/collections/{id}/items` with
  `{ "item_ids": ["saved-item-uuid"] }` — move unassigned `other` items into
  `{id}`.
- **DELETE** `http://localhost:8080/api/v1/collections/{id}/items/{item_id}` —
  undo a manual assignment (`403` for imported memberships).
- **POST** `http://localhost:8080/api/v1/items/{item_id}/move` with
  `{ "from_collection_id": "uuid-a", "to_collection_id": "uuid-b" }` — move a
  manually assigned item between collections.

## Errors and troubleshooting

- `401 Unauthorized`: missing or expired `rs_auth_session` cookie (sign in via
  `/api/v1/auth/login` first, and verify `AUTH_COOKIE_SECURE=false` when using
  `http://localhost`).
- `403 Forbidden`: email verification pending on login, or attempting to modify
  an imported/synced collection or membership.
- `422 Unprocessable Entity`: missing multipart file, invalid JSON, or wrong
  Instagram export shape.
- `429 Too Many Requests`: verification/reset email 60 s cooldown or X 24 h
  manual sync cooldown active (check `Retry-After` / `retry_after_seconds`).
- `502 Bad Gateway`: email provider (Resend) rejected delivery — inspect
  `backend::email` logs in the backend terminal.
- `500 Internal Server Error`: database or persistence failure — verify
  `DATABASE_URL` and PostgreSQL connectivity.
