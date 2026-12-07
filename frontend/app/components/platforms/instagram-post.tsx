import { SavedPostDetails } from "../saved-post-details";
import { PlatformPost } from "./platform-post";
import type { InstagramSavedPost } from "../../lib/platforms/instagram-api";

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
  const permalink = getPermalink(post);
  const author = post.owner_name || post.owner_username || "Instagram post";

  return (
    <PlatformPost
      header={
        <div className="post-source">
          <a
            href={permalink}
            target="_blank"
            rel="noreferrer"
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
        <iframe
          key={post.id}
          src={getEmbedUrl(post)}
          title={post.title || post.caption || "Instagram Reel"}
          className="instagram-embed"
          allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
          allowFullScreen
        />
      }
      details={
        <SavedPostDetails
          caption={post.caption}
          labels={post.hashtags.map((tag) => `#${tag}`)}
          savedAt={post.saved_at}
          permalink={permalink}
          linkLabel="View on Instagram"
        />
      }
    />
  );
}