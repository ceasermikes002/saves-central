import { ImageResponse } from "next/og";

export const alt =
  "Saves Central — Save, sync, and search Instagram, X, YouTube, Pinterest, and TikTok saves in one private library";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const FEATURE_PILLS = [
  "Instagram & Pinterest Exports",
  "X OAuth Sync",
  "YouTube Playlists",
  "TikTok Favorites",
  "Keyword & AI Search",
] as const;

export default function OpenGraphImage() {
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
            flexDirection: "column",
            gap: "22px",
            maxWidth: "980px",
          }}
        >
          <div
            style={{
              fontSize: "68px",
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: "-0.045em",
            }}
          >
            A central hub for everything you save.
          </div>
          <div
            style={{
              fontSize: "28px",
              lineHeight: 1.4,
              color: "#4F4B45",
              maxWidth: "860px",
            }}
          >
            Sync X bookmarks automatically, import Instagram, YouTube,
            Pinterest, and TikTok exports, and search every collection out of
            the feed.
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
          {FEATURE_PILLS.map((label) => (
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
