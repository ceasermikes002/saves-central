"use client";

import { useState } from "react";
import type { AllSavesItem } from "../lib/all-saves-api";
import { extractTikTokVideoId } from "../lib/platforms/tiktok-api";

interface AllSavesCardPreviewProps {
  item: AllSavesItem;
}

function getPreviewThumbnail(item: AllSavesItem): {
  src: string;
  alt: string;
  badge: string | null;
} | null {
  const firstWithImage = item.media.find(
    (entry) => entry.url || entry.previewImageUrl,
  );
  if (!firstWithImage) return null;
  const src = firstWithImage.url || firstWithImage.previewImageUrl;
  if (!src) return null;

  let badge: string | null = null;
  if (firstWithImage.type === "video") {
    badge = "Video";
  } else if (firstWithImage.type === "animated_gif") {
    badge = "GIF";
  } else if (item.media.length > 1) {
    badge = `+${item.media.length - 1}`;
  }

  return {
    src,
    alt: firstWithImage.altText || "Saved post preview",
    badge,
  };
}

export function hasInlineTikTokPreview(item: AllSavesItem): boolean {
  return (
    item.platform === "tiktok" &&
    extractTikTokVideoId(item.external_id, item.canonical_url) !== null
  );
}

function TikTokCardPreview({ item }: AllSavesCardPreviewProps) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const thumbnail = getPreviewThumbnail(item);
  const isPhotoPost = item.raw_data?.is_video === false;
  const showPoster = Boolean(thumbnail && !thumbFailed);

  // Never mount live TikTok `/embed/v2/` iframes inside the 24-card All Saves grid:
  // firing dozens of concurrent embed requests trips TikTok's embed WAF rate limit
  // ("Unable to load player"). The live player mounts on demand when the card is opened.
  return (
    <div className="all-saves-card-embed is-poster-only">
      {showPoster && thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumbnail.src}
          alt={thumbnail.alt}
          className="all-saves-card-embed-poster is-clear"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setThumbFailed(true)}
        />
      ) : null}
      <div className="all-saves-card-embed-scrim" aria-hidden="true">
        <span className="all-saves-card-embed-idle-icon">
          {isPhotoPost ? (
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="3.25" y="4.25" width="13.5" height="11.5" rx="2" />
              <circle cx="7.5" cy="8.25" r="1.25" className="icon-dot" />
              <path d="m4.5 14 3.5-3.5 2.5 2.5 2-2 3 3" />
            </svg>
          ) : (
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 4.5 15 10l-8 5.5v-11Z" />
            </svg>
          )}
        </span>
      </div>
      <span className="all-saves-card-thumb-badge">
        {isPhotoPost ? "Photos" : "Video"}
      </span>
      <span className="all-saves-card-embed-cta">
        {isPhotoPost ? "Preview post" : "Play video"}
      </span>
    </div>
  );
}

export function AllSavesCardPreview({ item }: AllSavesCardPreviewProps) {
  const videoId =
    item.platform === "tiktok"
      ? extractTikTokVideoId(item.external_id, item.canonical_url)
      : null;

  if (videoId) {
    return <TikTokCardPreview item={item} />;
  }

  const thumbnail = getPreviewThumbnail(item);
  if (!thumbnail) return null;

  return (
    <div className="all-saves-card-thumb">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={thumbnail.src}
        alt={thumbnail.alt}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      {thumbnail.badge ? (
        <span className="all-saves-card-thumb-badge">{thumbnail.badge}</span>
      ) : null}
    </div>
  );
}
