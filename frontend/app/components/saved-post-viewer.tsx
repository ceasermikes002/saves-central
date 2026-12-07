"use client";

import type { ReactNode } from "react";
import type { LibraryPage } from "../lib/saved-library-types";

interface SavedPostViewerProps<TItem> {
  item: TItem | null;
  pageData: LibraryPage<TItem> | null;
  itemIndex: number;
  loading: boolean;
  error: string | null;
  emptyMessage: string;
  emptyItemsMessage: string;
  onRetry: () => void;
  onNavigate: (direction: -1 | 1) => void;
  renderItem: (item: TItem) => ReactNode;
}

function NavigationButton({
  direction,
  disabled,
  onClick,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  onClick: () => void;
}) {
  const previous = direction === "previous";
  return (
    <button
      data-slot="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={previous ? "Previous post" : "Next post"}
      className="post-nav-button"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d={previous ? "M15 18l-6-6 6-6" : "M9 18l6-6-6-6"} />
      </svg>
    </button>
  );
}

export function SavedPostViewer<TItem>({
  item,
  pageData,
  itemIndex,
  loading,
  error,
  emptyMessage,
  emptyItemsMessage,
  onRetry,
  onNavigate,
  renderItem,
}: SavedPostViewerProps<TItem>) {
  if (loading) {
    return <p className="viewer-message" role="status">Loading saved posts</p>;
  }
  if (error) {
    return (
      <div className="viewer-message viewer-error" role="alert">
        <p>{error}</p>
        <button onClick={onRetry} className="text-button">
          Try again
        </button>
      </div>
    );
  }
  if (!pageData) {
    return <div className="viewer-message">{emptyMessage}</div>;
  }
  if (pageData.items.length === 0 || !item) {
    return (
      <div className="viewer-message empty-state">
        <p>No saved posts here yet.</p>
        <span>{emptyItemsMessage}</span>
      </div>
    );
  }

  const atFirstPost = pageData.page === 1 && itemIndex === 0;
  const atLastPost =
    pageData.page === pageData.totalPages &&
    itemIndex >= pageData.items.length - 1;

  return (
    <div className="post-navigation">
      <NavigationButton
        direction="previous"
        disabled={atFirstPost}
        onClick={() => onNavigate(-1)}
      />
      {renderItem(item)}
      <NavigationButton
        direction="next"
        disabled={atLastPost}
        onClick={() => onNavigate(1)}
      />
    </div>
  );
}