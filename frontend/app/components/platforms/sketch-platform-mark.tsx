import type { PlatformId } from "../../platforms/platform-registry";

interface SketchPlatformMarkProps {
  platform: Extract<
    PlatformId,
    "x" | "instagram" | "youtube" | "pinterest" | "tiktok"
  >;
}

const PLATFORM_NAMES: Record<SketchPlatformMarkProps["platform"], string> = {
  x: "X",
  instagram: "Instagram",
  youtube: "YouTube",
  pinterest: "Pinterest",
  tiktok: "TikTok",
};

/**
 * Hand-drawn ink-and-highlighter SVG platform marks designed to sit inline
 * inside editorial copy in place of platform text names while keeping full
 * screen-reader and SEO text via `.sr-only`.
 */
export function SketchPlatformMark({ platform }: SketchPlatformMarkProps) {
  const label = PLATFORM_NAMES[platform];

  return (
    <span
      className={`sketch-platform-mark is-${platform}`}
      title={label}
      aria-label={label}
      role="img"
    >
      <span className="sr-only">{label}</span>
      {platform === "x" && (
        <svg
          aria-hidden="true"
          viewBox="0 0 28 24"
          fill="none"
          className="sketch-platform-svg is-x"
        >
          {/* Felt-tip highlighter under-stroke */}
          <path
            d="M4.6 19.8c4.4-4.2 11.4-11 18.2-15.6"
            className="sketch-mark-wash"
            strokeWidth="5.2"
          />
          {/* Hand-inked double-bar X diagonal (top-left to bottom-right) */}
          <path
            d="M5.4 3.8c3.6 4.7 8.4 11.4 12.1 16.5l4.9-.2c-3.5-5.3-8.5-11.9-12-16.4l-5 .1Z"
            className="sketch-mark-ink"
            strokeWidth="1.65"
          />
          {/* Sketchy secondary ink pass for organic character */}
          <path
            d="M6.2 4.3c3.4 4.8 8 11 11.6 15.6"
            className="sketch-mark-ink-fine"
            strokeWidth="0.95"
          />
          {/* Crossing diagonal (top-right to bottom-left) */}
          <path
            d="M21.4 3.6c-4.9 5.5-10.3 11.2-16 16.8"
            className="sketch-mark-ink"
            strokeWidth="1.9"
          />
          <path
            d="M22.2 4.2c-4.7 5.2-9.8 10.7-15.4 15.9"
            className="sketch-mark-ink-fine"
            strokeWidth="0.9"
          />
        </svg>
      )}

      {platform === "instagram" && (
        <svg
          aria-hidden="true"
          viewBox="0 0 26 26"
          fill="none"
          className="sketch-platform-svg is-instagram"
        >
          {/* Soft lime marker wash behind the lens */}
          <path
            d="M6.2 19.6c3.8-3.4 9.5-9.2 13.7-13.3"
            className="sketch-mark-wash"
            strokeWidth="6.2"
          />
          {/* Hand-drawn rounded camera outline with slight sketchbook wobble */}
          <path
            d="M7.6 3.5c3.5-.3 7.6-.2 10.9.1 2.4.2 3.8 1.7 4 4.2.2 3.4.2 7.2-.1 10.5-.2 2.5-1.7 4.1-4.2 4.3-3.5.3-7.3.2-10.7 0-2.5-.2-4-1.8-4.2-4.3-.2-3.4-.2-7.1.1-10.5.2-2.4 1.7-4 4.2-4.3Z"
            className="sketch-mark-ink"
            strokeWidth="1.65"
          />
          {/* Subtle second sketch pass along top/right edge */}
          <path
            d="M8.4 4.2c3.2-.2 6.8-.1 9.7.1 2 .2 3.2 1.4 3.4 3.4"
            className="sketch-mark-ink-fine"
            strokeWidth="0.85"
          />
          {/* Hand-drawn imperfect center lens */}
          <path
            d="M13.2 8.7c2.4-.1 4.4 1.8 4.3 4.3-.1 2.5-2 4.4-4.5 4.3-2.5-.1-4.3-2-4.2-4.4.1-2.4 2-4.1 4.4-4.2Z"
            className="sketch-mark-ink"
            strokeWidth="1.65"
          />
          <path
            d="M12.6 9.3c2-.2 3.8 1.2 4 3.3"
            className="sketch-mark-ink-fine"
            strokeWidth="0.85"
          />
          {/* Inked flash dot */}
          <circle cx="18.5" cy="7.5" r="1.25" className="sketch-mark-dot" />
        </svg>
      )}

      {platform === "youtube" && (
        <svg
          aria-hidden="true"
          viewBox="0 0 32 24"
          fill="none"
          className="sketch-platform-svg is-youtube"
        >
          {/* Felt-tip highlighter fill wash inside the play screen */}
          <path
            d="M7.2 12.6c5.4-.5 12.1-.7 17.7-.2"
            className="sketch-mark-wash"
            strokeWidth="9.5"
          />
          {/* Hand-drawn rounded widescreen television frame */}
          <path
            d="M7.1 3.7c5.7-.4 12.1-.4 17.8 0 2.7.2 4.2 1.8 4.4 4.5.3 2.5.3 5.2 0 7.7-.3 2.7-1.8 4.3-4.5 4.5-5.7.4-12 .4-17.6 0-2.8-.2-4.3-1.8-4.6-4.5-.2-2.6-.2-5.1 0-7.7.3-2.7 1.8-4.3 4.5-4.5Z"
            className="sketch-mark-ink"
            strokeWidth="1.65"
          />
          {/* Light sketchbook over-stroke */}
          <path
            d="M8.1 4.4c5.1-.3 11-.3 16.1 0 2.1.2 3.5 1.2 3.8 3.2"
            className="sketch-mark-ink-fine"
            strokeWidth="0.85"
          />
          {/* Hand-sketched play triangle */}
          <path
            d="M13.1 8.4c0 2.4-.1 4.9.1 7.3 2.3-1.2 4.7-2.4 7-3.7-2.3-1.3-4.7-2.5-7.1-3.6Z"
            className="sketch-mark-fill"
            strokeWidth="1.45"
          />
        </svg>
      )}

      {platform === "pinterest" && (
        <svg
          aria-hidden="true"
          viewBox="0 0 26 26"
          fill="none"
          className="sketch-platform-svg is-pinterest"
        >
          {/* Felt-tip lime highlighter wash behind the pin loop */}
          <path
            d="M6.8 14.8c2.6-4.1 6.7-7.4 11.4-7.9"
            className="sketch-mark-wash"
            strokeWidth="6.4"
          />
          {/* Hand-sketched Pinterest circular badge */}
          <path
            d="M13.3 2.8c5.8-.2 10.2 4.4 10 10.2-.2 5.7-4.8 10.2-10.5 10-5.7-.2-10.1-4.8-9.9-10.5.2-5.5 4.7-9.6 10.4-9.7Z"
            className="sketch-mark-ink"
            strokeWidth="1.55"
          />
          {/* Hand-inked Pinterest "P" pin stem and loop */}
          <path
            d="M10.8 20.6c.7-2.9 1.6-6.2 2.2-8.7.3-1.3 1.4-2.1 2.7-2 1.5.1 2.4 1.3 2.2 2.9-.2 1.8-1.4 3.2-3 3.2-1 0-1.6-.6-1.8-1.3"
            className="sketch-mark-ink"
            strokeWidth="1.85"
          />
          <path
            d="M9.7 15.1c-1.1-.8-1.6-2.3-1.3-4 .5-2.6 2.9-4.5 5.8-4.4 3.1.1 5.1 2.2 4.9 5.1-.2 2.9-2.2 5.3-4.8 5.2"
            className="sketch-mark-ink"
            strokeWidth="1.55"
          />
          <path
            d="M11.3 19.6c.6-2.4 1.3-5.1 1.9-7.5"
            className="sketch-mark-ink-fine"
            strokeWidth="0.9"
          />
        </svg>
      )}

      {platform === "tiktok" && (
        <svg
          aria-hidden="true"
          viewBox="0 0 26 26"
          fill="none"
          className="sketch-platform-svg is-tiktok"
        >
          {/* Felt-tip lime highlighter wash echoing TikTok's iconic offset note silhouette */}
          <path
            d="M15.1 4.1v12.3a4.5 4.5 0 1 1-4.2-4.4M15.4 5.2c1 2.2 2.7 3.7 5.2 4.3"
            className="sketch-mark-wash"
            strokeWidth="4.6"
          />
          {/* Hand-inked closed TikTok musical note outline */}
          <path
            d="M17.2 3.2c.4 2.4 1.7 4.1 4.1 4.9v3.7a10.2 10.2 0 0 1-4.1-1.4v6.1a6.2 6.2 0 1 1-6.2-6.2c.45 0 .9.05 1.35.15v3.8a2.6 2.6 0 1 0 1.25 2.25V3.3c1.2-.1 2.4-.1 3.6-.1Z"
            className="sketch-mark-ink"
            strokeWidth="1.6"
          />
          {/* Light sketchbook echo pass along the stem, top flag, and lower bowl */}
          <path
            d="M17.7 4.1c.5 2 1.7 3.4 3.4 4.1"
            className="sketch-mark-ink-fine"
            strokeWidth="0.85"
          />
          <path
            d="M13.2 4.1v12.1a3.2 3.2 0 0 1-3.1 3.4c-1.4 0-2.5-.9-2.8-2.2"
            className="sketch-mark-ink-fine"
            strokeWidth="0.85"
          />
        </svg>
      )}
    </span>
  );
}
