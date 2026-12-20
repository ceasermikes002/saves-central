"use client";

import { useState } from "react";
import { SavedPostDetails } from "../saved-post-details";
import { ExternalDownloaderButton } from "./download-action";
import { PlatformPost } from "./platform-post";
import type { InstagramSavedPost } from "../../lib/platforms/instagram-api";
import { Loader } from "@/components/ui/loader";

function getPermalink(post: InstagramSavedPost) {
  return post.canonical_url || post.url;
}

function getEmbedUrl(post: InstagramSavedPost) {
  const embedUrl = new URL(getPermalink(post));
  embedUrl.search = "";
  embedUrl.hash = "";
  return `${embedUrl.toString().replace(/\/$/, "")}/embed`;
}

export function InstagramPost({ post }: { post: InstagramSavedPost }) {
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const permalink = getPermalink(post);
  const author = post.owner_name || post.owner_username || "Instagram post";

  return (
    <PlatformPost
      header={
        <div className="post-source">
          <a
            href={permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="post-author"
          >
            {author}
          </a>
          {post.owner_username && (
            <span className="post-username">
              @{post.owner_username}
            </span>
          )}
        </div>
      }
      media={
        <div className="instagram-embed-container">
          {!embedLoaded && (
            <div className="instagram-embed-loading" aria-live="polite">
              <Loader
                variant="dots"
                size={32}
                speed={1}
                label="Loading Instagram post…"
              />
            </div>
          )}
          <iframe
            src={getEmbedUrl(post)}
            title={post.title || post.caption || "Instagram Reel"}
            className="instagram-embed"
            onLoad={() => setEmbedLoaded(true)}
            allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
            allowFullScreen
          />
        </div>
      }
      details={
        <SavedPostDetails
          caption={post.caption}
          labels={post.hashtags.map((tag) => `#${tag}`)}
          savedAt={post.saved_at}
          permalink={permalink}
          linkLabel="View on Instagram"
          actions={
            <ExternalDownloaderButton
              postUrl={permalink}
              serviceName="SaveFromIns"
              serviceUrl="https://savefromins.com/"
            />
          }
        />
      }
    />
  );
}