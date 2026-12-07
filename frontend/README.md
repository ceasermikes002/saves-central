This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

For connecting the UI to the backend collections API and rendering Instagram
Reels, see the [frontend integration guide](../docs/frontend-integration.md).

## Platform integrations

The application shell and shared library navigation are platform-neutral.
Each platform owns its API adapter and its library/post components:

- Register the platform and its library component in
  `app/platforms/platform-registry.ts`.
- Add its platform-specific response parsing and mapping in `app/lib/platforms/`.
  Platform APIs should map their response into the shared
  `PlatformLibraryApi<TItem>` UI contract; do not reuse another platform's
  response types.
- Reuse `useSavedLibrary` for collection loading and page navigation when that
  platform has collections and page-based results. Platforms with a different
  browsing model can provide their own library component instead.
- Implement the platform's post viewer separately under
  `app/components/platforms/`.

Instagram is currently connected. TikTok and X have separate placeholders and
should be given their own backend routes and response adapters when those
integrations are implemented.

Successful, validated API adapter results are cached in memory by platform and
request parameters until the page is reloaded. Failed requests are not cached,
and API responses are marked `no-store` at the HTTP layer so this session cache
is the only caching policy. Call `clearApiResponseCache()` after a future
mutation that should refresh library data without a reload.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
