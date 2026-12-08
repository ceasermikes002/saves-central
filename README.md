# Saves Central

Saves Central is a personal library for browsing saved social posts. The
repository contains a Rust API backend and a Next.js frontend. Instagram
collections and saved posts are currently connected; TikTok and X have
platform-specific frontend placeholders ready for future integrations.

## Repository layout

| Path | Purpose |
| --- | --- |
| [`backend/`](./backend/) | Rust/Axum API, PostgreSQL persistence, and Instagram export importer |
| [`frontend/`](./frontend/) | Next.js application and platform-specific UI integrations |
| [`docs/frontend-integration.md`](./docs/frontend-integration.md) | Backend API shape and frontend integration notes |
| [`docs/postman.md`](./docs/postman.md) | Postman walkthrough for importing and browsing Instagram saves |

## Requirements

- Rust toolchain with Cargo
- PostgreSQL
- Node.js and pnpm

## Run locally

The backend and Next.js development server both default to port `3000`, so run
the backend on port `8080` when developing the frontend.

1. Configure the backend database connection and auth secret in `backend/.env` (see `backend/.env.example`):

   ```dotenv
   DATABASE_URL=postgres://USER:PASSWORD@localhost/DATABASE
   AUTH_SECRET=replace-with-a-random-secret-at-least-32-bytes-long
   AUTH_COOKIE_SECURE=false
   ```

   Keep `AUTH_COOKIE_SECURE=true` (the default) behind HTTPS in production.

2. Start the backend. It applies the SQL migrations at startup:

   ```sh
   cd backend
   PORT=8080 cargo run
   ```

3. Configure the frontend proxy target in `frontend/.env`:

   ```dotenv
   BACKEND_URL=http://localhost:8080
   ```

4. In another terminal, install frontend dependencies and start Next.js:

   ```sh
   cd frontend
   pnpm install
   pnpm dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

The frontend calls same-origin Next.js route handlers, which proxy requests to
`BACKEND_URL`. This avoids browser CORS configuration and keeps the backend URL
out of client-side API calls.

## Authentication API (`rs-auth`)

Authentication is powered by [`rs-auth`](https://rs-auth.com/) using PostgreSQL-backed sessions and signed HTTP-only cookies:

- `POST /api/v1/auth/signup` registers an account (`email`, `password`, optional `name`) and signs the user in.
- `POST /api/v1/auth/login` authenticates with `email` and `password`.
- `GET /api/v1/auth/session` returns the active user and session (`401` when signed out).
- `POST /api/v1/auth/logout` revokes the active session and clears the cookie.

## Instagram API

All endpoints below require an authenticated session cookie and are strictly scoped to the signed-in user:

- `POST /api/v1/imports/instagram` imports `saved_posts.json` and
  `saved_collections.json` as multipart form-data fields named `saved_posts`
  and `saved_collections`.
- `GET /api/v1/imports/{id}` retrieves an import batch result.
- `GET /api/v1/collections` lists collections and saved-post counts.
- `GET /api/v1/collections/{id}/items?page=1&per_page=20` retrieves a
  paginated collection page. `per_page` is limited to 100.

See the [Postman walkthrough](./docs/postman.md) for an import example and the
[frontend integration guide](./docs/frontend-integration.md) for response
details and Instagram embed behavior.

## Validate

Run backend tests from `backend/`:

```sh
cargo test
```

Run frontend lint and production build from `frontend/`:

```sh
pnpm lint
pnpm build
```

## Platform architecture

The frontend keeps platform response parsing, API calls, and post rendering
separate. To add a platform, register its library component in
`frontend/app/platforms/platform-registry.ts`, implement its API adapter under
`frontend/app/lib/platforms/`, and add its platform-specific renderer under
`frontend/app/components/platforms/`. See the [frontend README](./frontend/README.md)
for details.
