import { ImageResponse } from "next/og";
import {
  PUBLIC_GUIDES,
  SITE_DESCRIPTION,
  SITE_NAME,
  getGuideBySlug,
} from "../../lib/seo";

export const alt =
  "Saves Central — Free guide to organize your social media saves across Instagram, X, YouTube, Pinterest, and TikTok";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const MAX_SUMMARY_CHARS = 165;

export function generateStaticParams(): Array<{ slug: string }> {
  return PUBLIC_GUIDES.map((guide) => ({ slug: guide.slug }));
}

function truncateSummary(text: string): string {
  if (text.length <= MAX_SUMMARY_CHARS) {
    return text;
  }
  const sliced = text.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

export default async function GuideOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const guide = getGuideBySlug(slug);

  const category = guide?.category ?? "Guide";
  const title =
    guide?.title ?? "Free Website to Organize All Your Social Media Saves";
  const summary = truncateSummary(guide?.summary ?? SITE_DESCRIPTION);
  const readingTime = guide?.readingTime ?? "Quick read";
  const videoDuration = guide?.video?.durationLabel;
  const titleFontSize = title.length > 62 ? "48px" : "56px";

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          height: "100%",
          padding: "60px 72px",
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
              {SITE_NAME}
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
            }}
          >
            {videoDuration && (
              <div
                style={{
                  display: "flex",
                  padding: "8px 18px",
                  borderRadius: "999px",
                  border: "1.5px solid #D9D5CC",
                  backgroundColor: "#FFFFFF",
                  fontSize: "19px",
                  fontWeight: 500,
                  color: "#4F4B45",
                }}
              >
                {`Video · ${videoDuration}`}
              </div>
            )}
            <div
              style={{
                display: "flex",
                padding: "8px 20px",
                borderRadius: "999px",
                border: "1.5px solid #050406",
                backgroundColor: "#B4F81A",
                fontSize: "20px",
                fontWeight: 600,
                color: "#050406",
              }}
            >
              {category}
            </div>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "1020px",
          }}
        >
          <div
            style={{
              fontSize: titleFontSize,
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.04em",
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.42,
              color: "#4F4B45",
              maxWidth: "940px",
            }}
          >
            {summary}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            paddingTop: "18px",
            borderTop: "1.5px solid #E6E1D8",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
            }}
          >
            <div
              style={{
                display: "flex",
                padding: "8px 18px",
                borderRadius: "999px",
                border: "1.5px solid #D9D5CC",
                backgroundColor: "#FFFFFF",
                fontSize: "19px",
                fontWeight: 500,
                color: "#1B1917",
              }}
            >
              {readingTime}
            </div>
            <span
              style={{
                fontSize: "20px",
                fontWeight: 500,
                color: "#4F4B45",
              }}
            >
              Free Guide · saves-central.xyz
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
