"use client";

import { SavedPostDetails } from "../saved-post-details";
import {
  ExternalDownloaderButton,
  NativeDownloadLink,
} from "./download-action";
import { PlatformPost } from "./platform-post";
import type { XSavedPost } from "../../lib/platforms/x-api";

function getPermalink(post: XSavedPost) {
  return post.canonical_url || post.url;
}

function formatShortDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function formatMetric(value: number | null): string | null {
  if (value === null) return null;
  return new Intl.NumberFormat(undefined, { notation: "compact" }).format(value);
}

export function XPost({ post }: { post: XSavedPost }) {
  const permalink = getPermalink(post);
  const author = post.owner_name || post.owner_username || "X post";
  const postedDate = formatShortDate(post.tweet_created_at);

  const mediaWithImage = post.media
    .map((item) => ({
      ...item,
      normalizedType: item.type.toLowerCase(),
      src: item.url || item.previewImageUrl,
    }))
    .filter((item): item is typeof item & { src: string } => Boolean(item.src));

  const isVideoOrGifType = (type: string) =>
    type === "video" || type === "animated_gif";

  const photoMedia = mediaWithImage.filter(
    (item) => !isVideoOrGifType(item.normalizedType),
  );
  const hasVideoOrGif = post.media.some((item) =>
    isVideoOrGifType(item.type.toLowerCase()),
  );
  const tweetSlug = post.external_id || post.id;

  const metricPills = [
    post.metrics?.replyCount !== null && post.metrics?.replyCount !== undefined
      ? { label: "Replies", value: formatMetric(post.metrics.replyCount) }
      : null,
    post.metrics?.retweetCount !== null && post.metrics?.retweetCount !== undefined
      ? { label: "Reposts", value: formatMetric(post.metrics.retweetCount) }
      : null,
    post.metrics?.likeCount !== null && post.metrics?.likeCount !== undefined
      ? { label: "Likes", value: formatMetric(post.metrics.likeCount) }
      : null,
    post.metrics?.bookmarkCount !== null && post.metrics?.bookmarkCount !== undefined
      ? { label: "Bookmarks", value: formatMetric(post.metrics.bookmarkCount) }
      : null,
  ].filter(
    (entry): entry is { label: string; value: string } =>
      entry !== null && entry.value !== null,
  );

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
            {author}
          </a>
          {post.owner_username && (
            <span className="post-username">@{post.owner_username}</span>
          )}
        </div>
      }
      media={
        <div className="x-post-card">
          <div className="x-post-card-head">
            <div className="x-post-author-block">
              <span className="x-post-author-name">{author}</span>
              {post.owner_username && (
                <span className="x-post-author-handle">
                  @{post.owner_username}
                </span>
              )}
            </div>
            {postedDate && (
              <time
                dateTime={post.tweet_created_at ?? undefined}
                className="x-post-timestamp"
              >
                {postedDate}
              </time>
            )}
          </div>

          <div className="x-post-card-body">
            {post.caption ? (
              <p className="x-post-text">{post.caption}</p>
            ) : (
              <p className="x-post-text x-post-text-muted">
                No post text stored for this bookmark.
              </p>
            )}

            {mediaWithImage.length > 0 && (
              <div
                className={`x-post-media-grid${mediaWithImage.length === 1 ? " is-single" : ""}`}
              >
                {mediaWithImage.slice(0, 4).map((item, idx) => (
                  <div key={item.mediaKey} className="x-post-media-tile">
                    <a
                      href={permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="x-post-media-link"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.src}
                        alt={item.altText || "Bookmarked X media"}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="x-post-media-img"
                      />
                    </a>
                    {!isVideoOrGifType(item.normalizedType) ? (
                      <NativeDownloadLink
                        url={item.src}
                        filename={`x-${tweetSlug}-${idx + 1}.jpg`}
                        label={`Download image ${idx + 1}`}
                        compact
                      />
                    ) : (
                      <span className="x-post-media-badge">
                        {item.normalizedType === "animated_gif"
                          ? "GIF"
                          : "Video"}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {metricPills.length > 0 && (
            <div className="x-post-metrics" aria-label="Post engagement">
              {metricPills.map((metric) => (
                <span key={metric.label} className="x-post-metric">
                  <strong>{metric.value}</strong> {metric.label}
                </span>
              ))}
            </div>
          )}
        </div>
      }
      details={
        <SavedPostDetails
          caption={null}
          labels={post.hashtags.map((tag) => `#${tag}`)}
          savedAt={post.saved_at}
          permalink={permalink}
          linkLabel="View on X"
          actions={
            <>
              {photoMedia.length === 1 && (
                <NativeDownloadLink
                  url={photoMedia[0].src}
                  filename={`x-${tweetSlug}.jpg`}
                  label="Download image"
                />
              )}
              {photoMedia.length > 1 &&
                photoMedia.slice(0, 4).map((photo, idx) => (
                  <NativeDownloadLink
                    key={photo.mediaKey}
                    url={photo.src}
                    filename={`x-${tweetSlug}-${idx + 1}.jpg`}
                    label={`Download image ${idx + 1}`}
                  />
                ))}
              {hasVideoOrGif && (
                <ExternalDownloaderButton
                  postUrl={permalink}
                  serviceName="Cobalt"
                  serviceUrl="https://cobalt.tools/"
                  label="Download video via Cobalt"
                />
              )}
            </>
          }
        />
      }
    />
  );
}
