interface SavedPostDetailsProps {
  caption: string | null;
  labels: string[];
  savedAt: string | null;
  permalink: string;
  linkLabel: string;
}

export function SavedPostDetails({
  caption,
  labels,
  savedAt,
  permalink,
  linkLabel,
}: SavedPostDetailsProps) {
  return (
    <div className="saved-details">
      {caption && <p className="post-caption">{caption}</p>}
      {labels.length > 0 && (
        <p className="post-labels">{labels.join(" ")}</p>
      )}
      {savedAt && (
        <p className="saved-date">
          Saved {new Date(savedAt).toLocaleDateString()}
        </p>
      )}
      <a
        href={permalink}
        target="_blank"
        rel="noreferrer"
        className="original-post-link"
      >
        {linkLabel}
      </a>
    </div>
  );
}