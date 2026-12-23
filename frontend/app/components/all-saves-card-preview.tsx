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

function TikTokCardPreview({ item, videoId }: AllSavesCardPreviewProps & {
  videoId: string;
}) {
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const thumbnail = getPreviewThumbnail(item);

  return (
    <div className="all-saves-card-embed">
      <iframe
        src={`https://www.tiktok.com/embed/v2/${encodeURIComponent(videoId)}`}
        title={item.title || item.caption || "TikTok video preview"}
        className="all-saves-card-embed-frame"
        loading="lazy"
        onLoad={() => setEmbedLoaded(true)}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
      {!embedLoaded ? (
        <div className="all-saves-card-embed-placeholder" aria-hidden="true">
          {thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbnail.src}
              alt=""
              className="all-saves-card-embed-poster"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="all-saves-card-embed-idle-icon">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 4.5 15 10l-8 5.5v-11Z" />
            </svg>
          </span>
        </div>
      ) : null}
      <span className="all-saves-card-embed-cta">Open TikTok ↗</span>
    </div>
  );
}

export function AllSavesCardPreview({ item }: AllSavesCardPreviewProps) {
  const videoId =
    item.platform === "tiktok"
      ? extractTikTokVideoId(item.external_id, item.canonical_url)
      : null;

  if (videoId) {
    return <TikTokCardPreview item={item} videoId={videoId} />;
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
