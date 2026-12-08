import type { ReactNode } from "react";

interface PlatformPostProps {
  header: ReactNode;
  media: ReactNode;
  details: ReactNode;
}

export function PlatformPost({ header, media, details }: PlatformPostProps) {
  return (
    <article className="platform-post">
      <div className="post-media">{media}</div>
      <div className="post-information">
        <div className="post-header">{header}</div>
        <div className="post-details">{details}</div>
      </div>
    </article>
  );
}
