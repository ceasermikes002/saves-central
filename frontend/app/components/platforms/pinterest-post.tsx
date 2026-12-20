"use client";

import { useState } from "react";
import type { PinterestSavedPin } from "../../lib/platforms/pinterest-api";
import { SavedPostDetails } from "../saved-post-details";
import {
  ExternalDownloaderButton,
  NativeDownloadLink,
} from "./download-action";
import { PlatformPost } from "./platform-post";

function getPermalink(pin: PinterestSavedPin): string {
  return pin.canonical_url || pin.url;
}

function buildDisplayCaption(pin: PinterestSavedPin): string | null {
  if (pin.title && pin.caption && pin.title !== pin.caption) {
    return `${pin.title}\n\n${pin.caption}`;
  }
  return pin.title || pin.caption;
}

export function PinterestPost({ post }: { post: PinterestSavedPin }) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);

  const permalink = getPermalink(post);
  const media = post.media;
  const activeSlide =
    media.length > 0 ? media[Math.min(slideIndex, media.length - 1)] : null;

  const activeSrc =
    activeSlide === null
      ? null
      : fallbackLevel === 0
        ? activeSlide.url
        : fallbackLevel === 1 && activeSlide.originalUrl
          ? activeSlide.originalUrl
          : null;

  const handleSlideChange = (nextIndex: number) => {
    setSlideIndex(nextIndex);
    setFallbackLevel(0);
  };

  const handleImageError = () => {
    setFallbackLevel((current) => {
      if (current === 0 && activeSlide?.originalUrl) {
        return 1;
      }
      return 2;
    });
  };

  const headerTitle = post.board_name || post.owner_name || "Pinterest pin";
  const displayCaption = buildDisplayCaption(post);
  const pinSlug = post.external_id || post.id;
  const downloadFilename =
    media.length > 1
      ? `pinterest-${pinSlug}-${slideIndex + 1}.jpg`
      : `pinterest-${pinSlug}.jpg`;

  return (
    <PlatformPost
      header={
        <div className="post-source">
          <div className="pinterest-post-head-row">
            <a
              href={post.owner_url || permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="post-author"
            >
              {headerTitle}
            </a>
            {(post.is_private || !post.alive || post.is_video) && (
              <div className="pinterest-status-badges">
                {post.is_video && (
                  <span className="pinterest-status-badge">Video</span>
                )}
                {post.is_private && (
                  <span className="pinterest-status-badge is-secret">
                    Secret
                  </span>
                )}
                {!post.alive && (
                  <span className="pinterest-status-badge is-unavailable">
                    Unavailable
                  </span>
                )}
              </div>
            )}
          </div>
          {post.owner_name ? (
            <span className="post-username">@{post.owner_name}</span>
          ) : null}
        </div>
      }
      media={
        <div className="pinterest-media-stage">
          {activeSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={activeSrc}
              alt={activeSlide?.altText || post.title || "Saved Pinterest pin"}
              className="pinterest-media-img"
              loading="eager"
              referrerPolicy="no-referrer"
              onError={handleImageError}
            />
          ) : (
            <div className="pinterest-media-fallback">
              <p>
                {post.alive
                  ? "Image preview unavailable"
                  : "This pin is no longer live on Pinterest"}
              </p>
              <a
                href={permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="landing-btn-primary landing-btn-sm"
              >
                Open on Pinterest
              </a>
            </div>
          )}

          {post.is_video && activeSrc && (
            <a
              href={permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="pinterest-video-pill"
            >
              Watch video on Pinterest ↗
            </a>
          )}

          {media.length > 1 && (
            <div
              className="pinterest-slide-controls"
              role="group"
              aria-label="Pin slides"
            >
              <button
                type="button"
                className="pinterest-slide-btn"
                disabled={slideIndex === 0}
                onClick={() => handleSlideChange(slideIndex - 1)}
                aria-label="Previous slide"
              >
                ‹
              </button>
              <span className="pinterest-slide-count">
                {slideIndex + 1} / {media.length}
              </span>
              <button
                type="button"
                className="pinterest-slide-btn"
                disabled={slideIndex >= media.length - 1}
                onClick={() => handleSlideChange(slideIndex + 1)}
                aria-label="Next slide"
              >
                ›
              </button>
            </div>
          )}
        </div>
      }
      details={
        <div className="pinterest-details-wrap">
          <SavedPostDetails
            caption={displayCaption}
            labels={post.hashtags.map((tag) => `#${tag}`)}
            savedAt={post.saved_at}
            permalink={permalink}
            linkLabel="Open on Pinterest"
            actions={
              post.is_video ? (
                <>
                  <ExternalDownloaderButton
                    postUrl={permalink}
                    serviceName="Cobalt"
                    serviceUrl="https://cobalt.tools/"
                    label="Download video via Cobalt"
                  />
                  {activeSlide && (
                    <NativeDownloadLink
                      url={activeSlide.originalUrl || activeSlide.url}
                      fallbackUrl={activeSlide.url}
                      filename={downloadFilename}
                      label="Download cover"
                    />
                  )}
                </>
              ) : activeSlide ? (
                <NativeDownloadLink
                  url={activeSlide.originalUrl || activeSlide.url}
                  fallbackUrl={activeSlide.url}
                  filename={downloadFilename}
                  label={
                    media.length > 1
                      ? `Download slide ${slideIndex + 1}`
                      : "Download image"
                  }
                />
              ) : null
            }
          />
          {post.canonical_link && (
            <div className="pinterest-source-link-wrap">
              <a
                href={post.canonical_link}
                target="_blank"
                rel="noopener noreferrer"
                className="pinterest-source-link"
              >
                Visit source site ↗
              </a>
            </div>
          )}
        </div>
      }
    />
  );
}
