import type { NextConfig } from "next";

const LLMS_TEXT_HEADERS = [
  { key: "Content-Type", value: "text/markdown; charset=utf-8" },
  {
    key: "Cache-Control",
    value: "public, max-age=3600, stale-while-revalidate=86400",
  },
  { key: "X-Robots-Tag", value: "all" },
];

const NOINDEX_HEADERS = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "saves-central.vercel.app" }],
        destination: "https://saves-central.xyz/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/llms.txt", headers: LLMS_TEXT_HEADERS },
      { source: "/llms-full.txt", headers: LLMS_TEXT_HEADERS },
      { source: "/library", headers: NOINDEX_HEADERS },
      { source: "/library/:path*", headers: NOINDEX_HEADERS },
      { source: "/settings", headers: NOINDEX_HEADERS },
      { source: "/settings/:path*", headers: NOINDEX_HEADERS },
      { source: "/api/:path*", headers: NOINDEX_HEADERS },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
