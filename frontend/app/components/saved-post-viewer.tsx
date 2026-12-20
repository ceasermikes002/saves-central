"use client";

import { useEffect, type ReactNode } from "react";
import type { LibraryPage } from "../lib/saved-library-types";

interface SavedPostViewerProps<TItem> {
  item: TItem | null;
  pageData: LibraryPage<TItem> | null;
  itemIndex: number;
  loading: boolean;
  error: string | null;
  emptyMessage: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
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
      type="button"
      data-slot="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={previous ? "Previous post" : "Next post"}
      className={`post-nav-button ${previous ? "is-previous" : "is-next"}`}
    >
      {previous ? (
        <>
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span className="post-nav-label">Previous</span>
        </>
      ) : (
        <>
          <span className="post-nav-label">Next</span>
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </>
      )}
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
  emptyDescription,
  emptyAction,
  emptyItemsMessage,
  onRetry,
  onNavigate,
  renderItem,
}: SavedPostViewerProps<TItem>) {
  const canNavigate = !loading && !error && Boolean(pageData && item && pageData.items.length > 0);
  const atFirstPost = !pageData || (pageData.page === 1 && itemIndex === 0);
  const atLastPost =
    !pageData ||
    (pageData.page === pageData.totalPages &&
      itemIndex >= pageData.items.length - 1);

  // Allow keyboard stepping between saved posts without hijacking text entry or browser shortcuts.
  useEffect(() => {
    if (!canNavigate) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && !atFirstPost) {
        event.preventDefault();
        onNavigate(-1);
      } else if (event.key === "ArrowRight" && !atLastPost) {
        event.preventDefault();
        onNavigate(1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [atFirstPost, atLastPost, canNavigate, onNavigate]);

  if (loading) {
    return (
      <p className="viewer-message" role="status" aria-live="polite">
        Loading saved posts…
      </p>
    );
  }
  if (error) {
    return (
      <div className="viewer-message viewer-error" role="alert">
        <p>{error}</p>
        <button type="button" onClick={onRetry} className="text-button">
          Try again
        </button>
      </div>
    );
  }
  if (!pageData) {
    return (
      <div className="viewer-message empty-state">
        <p>{emptyMessage}</p>
        {emptyDescription ? <span>{emptyDescription}</span> : null}
        {emptyAction ? (
          <div className="empty-state-action">{emptyAction}</div>
        ) : null}
      </div>
    );
  }
  if (pageData.items.length === 0 || !item) {
    return (
      <div className="viewer-message empty-state">
        <p>No saved posts here yet.</p>
        <span>{emptyItemsMessage}</span>
      </div>
    );
  }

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