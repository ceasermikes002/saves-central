import { ImageResponse } from "next/og";
import {
  COMPARISON_PAGES,
  getComparisonBySlug,
} from "../../lib/seo-comparisons";

export const alt =
  "Saves Central — Free social media bookmark manager comparison";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const FALLBACK_PILLS = [
  "$0 Free Forever",
  "X & YouTube Auto-Sync",
  "Instagram, Pinterest & TikTok",
  "Keyword & AI Search",
] as const;

export function generateStaticParams(): Array<{ slug: string }> {
  return COMPARISON_PAGES.map((page) => ({ slug: page.slug }));
}

export default async function ComparisonOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = getComparisonBySlug(slug);

  const badge = page?.badge ?? "Comparison";
  const headline =
    page?.h1Title ?? "Free Alternative to Organize All Your Social Saves";
  const subtitle =
    page?.cardSummary ??
    "Import Instagram, Pinterest, and TikTok exports, auto-sync X bookmarks and YouTube playlists, and search every collection for $0 forever.";
  const pills = page?.ogHighlights ?? FALLBACK_PILLS;

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          height: "100%",
          padding: "64px 72px",
          backgroundColor: "#FFFDF8",
          backgroundImage:
            "radial-gradient(circle at 86% 18%, rgba(180, 248, 26, 0.28), transparent 46%)",
          color: "#050406",
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "16px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "44px",
                height: "44px",
                borderRadius: "10px",
                backgroundColor: "#050406",
                border: "2px solid #050406",
              }}
            >
              <div
                style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "4px",
                  backgroundColor: "#B4F81A",
                }}
              />
            </div>
            <span
              style={{
                fontSize: "26px",
                fontWeight: 600,
                letterSpacing: "-0.03em",
              }}
            >
              Saves Central
            </span>
          </div>

          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: "999px",
              backgroundColor: "#B4F81A",
              border: "1.5px solid #050406",
              fontSize: "20px",
              fontWeight: 700,
              color: "#050406",
            }}
          >
            {badge}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "22px",
            maxWidth: "1020px",
          }}
        >
          <div
            style={{
              fontSize: "62px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.042em",
            }}
          >
            {headline}
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.4,
              color: "#4F4B45",
              maxWidth: "920px",
            }}
          >
            {subtitle}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px",
            alignItems: "center",
          }}
        >
          {pills.map((label) => (
            <div
              key={label}
              style={{
                display: "flex",
                padding: "10px 18px",
                borderRadius: "999px",
                border: "1.5px solid #D9D5CC",
                backgroundColor: "#FFFFFF",
                fontSize: "19px",
                fontWeight: 500,
                color: "#1B1917",
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size },
  );
}
