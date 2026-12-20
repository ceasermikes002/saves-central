"use client";

import { useState } from "react";
import { Loader } from "@/components/ui/loader";
import {
  extractYouTubeVideoId,
  type YouTubeSavedVideo,
} from "../../lib/platforms/youtube-api";
import { SavedPostDetails } from "../saved-post-details";
import { ExternalDownloaderButton } from "./download-action";
import { PlatformPost } from "./platform-post";

function getPermalink(video: YouTubeSavedVideo): string {
  return video.canonical_url || video.url;
}

export function YouTubePost({ post }: { post: YouTubeSavedVideo }) {
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const permalink = getPermalink(post);
  const videoId = extractYouTubeVideoId(post.external_id, permalink);
  const embedUrl = videoId
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0`
    : null;
  const channelLabel = post.owner_name || "YouTube video";
  const displayCaption = post.title || post.caption;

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
            {channelLabel}
          </a>
          {videoId ? <span className="post-username">{videoId}</span> : null}
        </div>
      }
      media={
        embedUrl ? (
          <div className="youtube-embed-container">
            {!embedLoaded && (
              <div className="youtube-embed-loading" aria-live="polite">
                <Loader
                  variant="dots"
                  size={32}
                  speed={1}
                  label="Loading YouTube video…"
                />
              </div>
            )}
            <iframe
              src={embedUrl}
              title={displayCaption || "YouTube video"}
              className="youtube-embed"
              onLoad={() => setEmbedLoaded(true)}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
        ) : (
          <div className="youtube-embed-fallback">
            <a
              href={permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="landing-btn-primary landing-btn-sm"
            >
              Watch on YouTube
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
          linkLabel="Watch on YouTube"
          actions={
            <ExternalDownloaderButton
              postUrl={permalink}
              serviceName="TurboScribe"
              serviceUrl="https://turboscribe.ai/downloader/youtube/video"
            />
          }
        />
      }
    />
  );
}
