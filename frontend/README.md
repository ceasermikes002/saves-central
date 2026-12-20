# Saves Central frontend

Next.js 16 (App Router + Turbopack) web application for Saves Central. Uses same-origin API route handlers (`app/api/v1/**`) to proxy requests and signed session cookies to the Rust backend, plus route-level auth enforcement in [`proxy.ts`](./proxy.ts).

For backend response details and Instagram embed behavior, see the [frontend integration guide](../docs/frontend-integration.md).

## Routes & features

| Route | Purpose |
| --- | --- |
| `/` | Product landing page with live session-aware navigation |
| `/login`, `/signup` | Split-panel authentication flows with inline unverified-email recovery and post-signup verification inbox state |
| `/verify-email` | Consumes single-use verification tokens (`POST /api/v1/auth/verify`), auto-signs in, and provides inline resend recovery |
| `/forgot-password`, `/reset-password` | Password recovery request (60 s cooldown) and single-use password reset form |
| `/library` | Protected workspace driven by URL search params (`?view=all|instagram|x|youtube|pinterest|tiktok|import&platform=...`) with cross-platform search/AI search, platform libraries, and the **Import & sync** workspace |
| `/settings/profile` | Profile display-name editor, account library stats, and permanent account deletion |
| `/settings/instagram` (`/settings/ig`), `/settings/x`, `/settings/youtube`, `/settings/pinterest` | Per-platform collection/playlist/board management and bulk organization for `Other` saves |

## Platform integrations

The application shell (`app/components/library-workspace.tsx`, `app/components/left-navigation.tsx`) is platform-neutral. Each platform owns its API adapter and library/post components:

- Register platforms and library components in `app/platforms/platform-registry.ts`.
- Keep response parsing and mapping isolated under `app/lib/platforms/` (`instagram-api.ts`, `x-api.ts`), mapping into the shared `PlatformLibraryApi<TItem>` contract.
- Reuse `useSavedLibrary` (`app/hooks/use-saved-library.ts`) for collection loading, pagination, and search.
- Implement platform-specific post renderers under `app/components/platforms/` (`instagram-post.tsx`, `x-post.tsx`, `tiktok-post.tsx`).

**Instagram**, **X**, **YouTube**, and **Pinterest** are live; **TikTok** is a placeholder ready for its backend importer and adapter.

### Client caching & proxy design

- Browser calls go exclusively to same-origin `/api/v1/*` route handlers (`app/lib/server/backend-proxy.ts`), which forward `Cookie` and `Set-Cookie` headers with `Cache-Control: private, no-store`.
- Validated read responses in `app/lib/saved-library-api.ts` are cached in memory per platform and query until reload or mutation (`clearApiResponseCache()`). Failed requests are never cached.
- Single-use token verification in `app/lib/auth-api.ts` deduplicates requests per token so React StrictMode double-effects never consume a verification token twice.

## Local development

`frontend/.env.development` automatically configures local development (`pnpm dev`) to proxy to `http://localhost:8080` and use `http://localhost:3000` as `NEXT_PUBLIC_SITE_URL`, overriding any deployed values in `frontend/.env`. Production builds (`pnpm build` / `pnpm start` / Vercel) ignore `.env.development`. Put personal dev overrides in `frontend/.env.development.local` (gitignored).

1. Install dependencies and start the dev server:

   ```sh
   pnpm install
   pnpm dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Checks

```sh
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```
