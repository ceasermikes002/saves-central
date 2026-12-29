import type { MetadataRoute } from "next";
import { PUBLIC_GUIDES, SITE_UPDATED_AT, SITE_URL } from "./lib/seo";
import { ORGANIZE_PAGES } from "./lib/seo-landing-pages";
import { COMPARISON_PAGES } from "./lib/seo-comparisons";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteDate = new Date(SITE_UPDATED_AT);

  return [
    {
      url: SITE_URL,
      lastModified: siteDate,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${SITE_URL}/organize`,
      lastModified: siteDate,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    ...ORGANIZE_PAGES.map((page) => ({
      url: `${SITE_URL}/organize/${page.slug}`,
      lastModified: new Date(page.updatedAt),
      changeFrequency: "monthly" as const,
      priority: page.slug === "free-social-media-saves-organizer" ? 0.95 : 0.9,
    })),
    {
      url: `${SITE_URL}/alternatives`,
      lastModified: siteDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    ...COMPARISON_PAGES.map((page) => ({
      url: `${SITE_URL}/alternatives/${page.slug}`,
      lastModified: new Date(page.updatedAt),
      changeFrequency: "monthly" as const,
      priority: 0.85,
    })),
    {
      url: `${SITE_URL}/guides`,
      lastModified: siteDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    ...PUBLIC_GUIDES.map((guide) => ({
      url: `${SITE_URL}/guides/${guide.slug}`,
      lastModified: new Date(guide.updatedAt),
      changeFrequency: "monthly" as const,
      priority: 0.85,
    })),
    {
      url: `${SITE_URL}/privacy-policy`,
      lastModified: new Date("2026-12-22"),
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ];
}
