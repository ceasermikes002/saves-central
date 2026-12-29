import type { MetadataRoute } from "next";
import { SITE_URL } from "./lib/seo";

const PRIVATE_PATHS = [
  "/api/",
  "/library",
  "/settings",
  "/verify-email",
  "/reset-password",
  "/forgot-password",
];

const AI_CRAWLERS = [
  "OAI-SearchBot",
  "GPTBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "anthropic-ai",
  "PerplexityBot",
  "Google-Extended",
  "Applebot-Extended",
] as const;

const PUBLIC_ALLOW_PATHS = [
  "/",
  "/organize",
  "/organize/",
  "/alternatives",
  "/alternatives/",
  "/guides",
  "/guides/",
  "/privacy-policy",
  "/llms.txt",
  "/llms-full.txt",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: PUBLIC_ALLOW_PATHS,
        disallow: PRIVATE_PATHS,
      },
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: PUBLIC_ALLOW_PATHS,
        disallow: PRIVATE_PATHS,
      })),
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
