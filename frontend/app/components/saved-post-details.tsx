import type { ReactNode } from "react";

interface SavedPostDetailsProps {
  caption: string | null;
  labels: string[];
  savedAt: string | null;
  permalink: string;
  linkLabel: string;
  actions?: ReactNode;
}

function formatSavedDate(isoDate: string): string | null {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    parsed,
  );
}

export function SavedPostDetails({
  caption,
  labels,
  savedAt,
  permalink,
  linkLabel,
  actions,
}: SavedPostDetailsProps) {
  const formattedDate = savedAt ? formatSavedDate(savedAt) : null;

  return (
    <div className="saved-details">
      {caption && <p className="post-caption">{caption}</p>}
      {labels.length > 0 && (
        <p className="post-labels">{labels.join(" ")}</p>
      )}
      {savedAt && formattedDate && (
        <p className="saved-date">
          Saved <time dateTime={savedAt}>{formattedDate}</time>
        </p>
      )}
      <div className="saved-details-actions">
        <a
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="original-post-link"
        >
          {linkLabel}
        </a>
        {actions}
      </div>
    </div>
  );
}