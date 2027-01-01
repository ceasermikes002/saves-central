"use client";

import { useState } from "react";
import { Loader } from "@/components/ui/loader";
import {
  extractTikTokVideoId,
  type TikTokSavedVideo,
} from "../../lib/platforms/tiktok-api";
import { SavedPostDetails } from "../saved-post-details";
import { ExternalDownloaderButton } from "./download-action";
import { PlatformPost } from "./platform-post";

function getPermalink(video: TikTokSavedVideo): string {
  return video.canonical_url || video.url;
}

export function TikTokPost({ post }: { post: TikTokSavedVideo }) {
  const isPhotoPost = post.is_video === false;
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [showPhotoEmbed, setShowPhotoEmbed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const permalink = getPermalink(post);
  const videoId = extractTikTokVideoId(post.external_id, permalink);
  const embedUrl = videoId
    ? `https://www.tiktok.com/embed/v2/${encodeURIComponent(videoId)}`
    : null;
  const shouldRenderEmbed = Boolean(embedUrl && (!isPhotoPost || showPhotoEmbed));
  const authorLabel =
    post.owner_name ||
    (post.owner_username ? `@${post.owner_username}` : "TikTok video");
  const displayCaption = post.title || post.caption;

  const handleReloadPlayer = () => {
    setEmbedLoaded(false);
    setReloadNonce((current) => current + 1);
  };

  return (
    <PlatformPost
      header={
        <div className="post-source">
          <a
            href={post.owner_url || permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="post-author"
          >
            {authorLabel}
          </a>
          {post.owner_username ? (
            <span className="post-username">@{post.owner_username}</span>
          ) : videoId ? (
            <span className="post-username">{videoId}</span>
          ) : null}
        </div>
      }
      media={
        shouldRenderEmbed && embedUrl ? (
          <div className="instagram-embed-container">
            {!embedLoaded && (
              <div className="instagram-embed-loading" aria-live="polite">
                <Loader
                  variant="dots"
                  size={32}
                  speed={1}
                  label="Loading TikTok video…"
                />
              </div>
            )}
            <iframe
              key={`${videoId}:${reloadNonce}`}
              src={embedUrl}
              title={displayCaption || "TikTok video"}
              className="instagram-embed"
              onLoad={() => setEmbedLoaded(true)}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
        ) : isPhotoPost && embedUrl ? (
          <div className="tiktok-photo-fallback">
            {post.thumbnail_url && !thumbFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={post.thumbnail_url}
                alt={displayCaption || "TikTok photo slideshow"}
                className="tiktok-photo-fallback-image"
                referrerPolicy="no-referrer"
                onError={() => setThumbFailed(true)}
              />
            ) : null}
            <div className="tiktok-photo-fallback-overlay">
              <span className="tiktok-photo-fallback-badge">
                TikTok photo slideshow
              </span>
              <p className="tiktok-photo-fallback-copy">
                TikTok&apos;s embedded video player often blocks Photo Mode
                slideshows.
              </p>
              <div className="tiktok-photo-fallback-actions">
                <a
                  href={permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="landing-btn-primary landing-btn-sm"
                >
                  Open on TikTok
                </a>
                <button
                  type="button"
                  className="landing-btn-secondary landing-btn-sm"
                  onClick={() => {
                    setEmbedLoaded(false);
                    setShowPhotoEmbed(true);
                  }}
                >
                  Try embedded player
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="youtube-embed-fallback">
            <a
              href={permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="landing-btn-primary landing-btn-sm"
            >
              Watch on TikTok
            </a>
          </div>
        )
      }
      details={
        <SavedPostDetails
          caption={displayCaption}
          labels={post.hashtags.map((tag) => `#${tag}`)}
          savedAt={post.saved_at}
          permalink={permalink}
          linkLabel="Watch on TikTok"
          actions={
            <>
              {shouldRenderEmbed ? (
                <button
                  type="button"
                  onClick={handleReloadPlayer}
                  className="post-action-button"
                  title="Reload the TikTok embed if TikTok temporarily throttled playback"
                >
                  Reload player
                </button>
              ) : null}
              <ExternalDownloaderButton
                postUrl={permalink}
                serviceName="SnapTik"
                serviceUrl="https://snaptik.app/"
              />
            </>
          }
        />
      }
    />
  );
}
