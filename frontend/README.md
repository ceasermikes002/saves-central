# Saves Central frontend

Next.js 16 (App Router + Turbopack) web application for Saves Central. Uses same-origin API route handlers (`app/api/v1/**`) to proxy requests and signed session cookies to the Rust backend, plus route-level auth enforcement in [`proxy.ts`](./proxy.ts).

For backend response details and Instagram embed behavior, see the [frontend integration guide](../docs/frontend-integration.md).

## Routes & features

| Route | Purpose |
| --- | --- |
| `/` | Product landing page with live session-aware navigation, platform overview, editorial Free vs. Pro pricing section (`/#pricing`), FAQ, and JSON-LD structured data |
| `/guides`, `/guides/[slug]` | Public step-by-step export & sync guides |
| `/login`, `/signup` | Split-panel authentication flows with inline unverified-email recovery and post-signup verification inbox state |
| `/verify-email` | Consumes single-use verification tokens (`POST /api/v1/auth/verify`), auto-signs in, and provides inline resend recovery |
| `/forgot-password`, `/reset-password` | Password recovery request (60 s cooldown) and single-use password reset form |
| `/library` | Protected workspace driven by URL search params (`?view=all|instagram|x|youtube|pinterest|tiktok|import&platform=...`) with cross-platform keyword & Gemini AI search (with monthly quota badge), platform libraries, and the **Import & sync** workspace |
| `/settings/profile` | Profile display-name & avatar customizer, Pro badge & plan status link, account library stats, and permanent account deletion |
| `/settings/billing` | Subscription status, Founding Pro / mobile-store notices, monthly Gemini AI & manual collection usage meters, Free vs. Pro comparison, Polar hosted checkout launch, post-checkout sync, and Customer Portal redirect |
| `/settings/instagram` (`/settings/ig`), `/settings/x`, `/settings/youtube`, `/settings/pinterest`, `/settings/tiktok` | Per-platform collection/playlist/board management and bulk organization for `Other` saves |

## Billing & `<ProBadge />` UI

- **Same-origin billing proxy routes (`app/api/v1/billing/`):**
  - `GET /api/v1/billing/status`
  - `POST /api/v1/billing/checkout`
  - `POST /api/v1/billing/portal`
  - `POST /api/v1/billing/sync`
- **Client API & shared cache:**
  - `app/lib/billing-api.ts` validates billing responses, checks redirect URL safety (`isSafeBillingRedirectUrl`), and preserves structured backend error codes (`managed_on_other_platform`, `already_subscribed`, `ai_search_limit_reached`, `manual_collection_limit_reached`).
  - `app/hooks/use-billing-status.ts` provides a deduplicated `useBillingStatus(userId)` hook (`useSyncExternalStore`) plus `publishBillingStatus` / `clearBillingStatusCache` so `LeftNavigation`, `ProfileSettingsView`, and `BillingSettingsView` stay in sync without redundant fetches.
- **Bespoke `<ProBadge />` (`app/components/pro-badge.tsx`):**
  - Obsidian-ink & warm champagne-gold medallion (`size="sm" | "md"`, optional `earlyAdopter` tooltip/rim) rendered beside Pro users' names in the sidebar account footer (`left-navigation.tsx`), Profile settings (`profile-settings-view.tsx`), Billing headers (`billing-settings-view.tsx`), and the landing page `#pricing` section (`app/page.tsx`).
  - Includes `<ProAvatarPip />` for collapsed desktop sidebars and the mobile-web topbar account button.

## Platform integrations

The application shell (`app/components/library-workspace.tsx`, `app/components/left-navigation.tsx`) is platform-neutral. Each platform owns its API adapter and library/post components:

- Register platforms and library components in `app/platforms/platform-registry.ts`.
- Keep response parsing and mapping isolated under `app/lib/platforms/` (`instagram-api.ts`, `x-api.ts`, `youtube-api.ts`, `pinterest-api.ts`, `tiktok-api.ts`), mapping into the shared `PlatformLibraryApi<TItem>` contract.
- Reuse `useSavedLibrary` (`app/hooks/use-saved-library.ts`) for collection loading, pagination, and search.
- Implement platform-specific post renderers under `app/components/platforms/` (`instagram-post.tsx`, `x-post.tsx`, `youtube-post.tsx`, `pinterest-post.tsx`, `tiktok-post.tsx`).

All 5 platforms (**Instagram**, **X**, **YouTube**, **Pinterest**, and **TikTok**) are live end-to-end.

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
