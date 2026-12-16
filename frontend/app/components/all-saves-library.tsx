"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  listAllSavedItems,
  toInstagramPost,
  toXPost,
  type AllSavesItem,
  type AllSavesPage,
  type PlatformFilter,
} from "../lib/all-saves-api";
import type { LibraryPlatform } from "../lib/saved-library-types";
import { ManualImportFreshness } from "./manual-import-freshness";
import { InstagramPost } from "./platforms/instagram-post";
import { PlatformIcon } from "./platforms/platform-icon";
import { XPost } from "./platforms/x-post";

const ALL_SAVES_PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 220;

interface AllSavesLibraryProps {
  onOpenImport: (platform?: LibraryPlatform) => void;
  onOpenPlatform: (platform: LibraryPlatform) => void;
}

function platformLabel(platform: LibraryPlatform): string {
  switch (platform) {
    case "instagram":
      return "Instagram";
    case "x":
      return "X";
    case "tiktok":
      return "TikTok";
  }
}

function formatSavedDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    parsed,
  );
}

function getPreviewThumbnail(item: AllSavesItem): {
  src: string;
  alt: string;
  badge: string | null;
} | null {
  const firstWithImage = item.media.find(
    (entry) => entry.url || entry.previewImageUrl,
  );
  if (!firstWithImage) return null;
  const src = firstWithImage.url || firstWithImage.previewImageUrl;
  if (!src) return null;

  let badge: string | null = null;
  if (firstWithImage.type === "video") {
    badge = "Video";
  } else if (firstWithImage.type === "animated_gif") {
    badge = "GIF";
  } else if (item.media.length > 1) {
    badge = `+${item.media.length - 1}`;
  }

  return {
    src,
    alt: firstWithImage.altText || "Saved post preview",
    badge,
  };
}

function SearchIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <circle cx="8.75" cy="8.75" r="5.75" />
      <path d="m13.25 13.25 3.75 3.75" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M6.5 3.5h6v6" />
      <path d="M12.5 3.5 6 10" />
      <path d="M11 9.5v2.75A1.25 1.25 0 0 1 9.75 13.5h-6A1.25 1.25 0 0 1 2.5 12.25v-6A1.25 1.25 0 0 1 3.75 5H6.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path d="m5 5 10 10M15 5 5 15" />
    </svg>
  );
}

function StepChevronIcon({ direction }: { direction: "previous" | "next" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path
        d={direction === "previous" ? "M15 18l-6-6 6-6" : "M9 18l6-6-6-6"}
      />
    </svg>
  );
}

/**
 * Cross-platform "All saves" library view with full-library search, live per-platform
 * filtering, a scannable card grid, and an in-place full-post preview dialog.
 */
export function AllSavesLibrary({
  onOpenImport,
  onOpenPlatform,
}: AllSavesLibraryProps) {
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const [result, setResult] = useState<{
    key: string;
    data: AllSavesPage;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(), []);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
      setPreviewIndex(null);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  const requestKey = `${platform}|${debouncedQuery}|${page}|${reloadNonce}`;
  const isFetching =
    result?.key !== requestKey && errorState?.key !== requestKey;
  const pageData = result?.data ?? null;
  const error =
    errorState?.key === requestKey ? errorState.message : null;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    listAllSavedItems({
      platform,
      query: debouncedQuery,
      page,
      perPage: ALL_SAVES_PAGE_SIZE,
      signal: controller.signal,
    })
      .then((data) => {
        if (cancelled) return;
        setResult({ key: requestKey, data });
        setErrorState(null);
      })
      .catch((caught: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setErrorState({
          key: requestKey,
          message:
            caught instanceof Error
              ? caught.message
              : "Could not load your saved items.",
        });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [platform, debouncedQuery, page, requestKey]);

  // Press `/` anywhere outside text inputs to jump straight to library-wide search.
  useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      if (previewIndex !== null) return;
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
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
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [previewIndex]);

  const activeItems = pageData?.items ?? [];
  const previewItem =
    previewIndex !== null && previewIndex < activeItems.length
      ? activeItems[previewIndex]
      : null;

  // Keyboard navigation inside the post preview modal (Esc to close, arrows to step).
  useEffect(() => {
    if (previewIndex === null) return;
    const handleModalKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPreviewIndex(null);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key === "ArrowLeft" && previewIndex > 0) {
        event.preventDefault();
        setPreviewIndex((idx) => (idx !== null && idx > 0 ? idx - 1 : idx));
      } else if (
        event.key === "ArrowRight" &&
        previewIndex < activeItems.length - 1
      ) {
        event.preventDefault();
        setPreviewIndex((idx) =>
          idx !== null && idx < activeItems.length - 1 ? idx + 1 : idx,
        );
      }
    };
    window.addEventListener("keydown", handleModalKey);
    return () => window.removeEventListener("keydown", handleModalKey);
  }, [previewIndex, activeItems.length]);

  const handleSelectPlatform = (next: PlatformFilter) => {
    if (next === platform) return;
    setPlatform(next);
    setPage(1);
    setPreviewIndex(null);
    stageRef.current?.scrollTo({ top: 0 });
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setPlatform("all");
    setPage(1);
    setPreviewIndex(null);
  };

  const handlePageChange = (nextPage: number) => {
    if (!pageData) return;
    const bounded = Math.max(1, Math.min(pageData.totalPages, nextPage));
    if (bounded === page) return;
    setPage(bounded);
    setPreviewIndex(null);
    stageRef.current?.scrollTo({ top: 0 });
  };

  const counts = pageData?.counts ?? {
    total: 0,
    instagram: 0,
    x: 0,
    tiktok: 0,
  };

  const platformFilters: {
    id: PlatformFilter;
    label: string;
    count: number;
    icon?: LibraryPlatform;
  }[] = [
    { id: "all", label: "All", count: counts.total },
    {
      id: "instagram",
      label: "Instagram",
      count: counts.instagram,
      icon: "instagram",
    },
    { id: "x", label: "X", count: counts.x, icon: "x" },
    ...(counts.tiktok > 0
      ? [
          {
            id: "tiktok" as const,
            label: "TikTok",
            count: counts.tiktok,
            icon: "tiktok" as const,
          },
        ]
      : []),
  ];

  const hasActiveFilter = debouncedQuery.length > 0 || platform !== "all";
  const rangeStart =
    pageData && pageData.totalItems > 0
      ? (pageData.page - 1) * pageData.perPage + 1
      : 0;
  const rangeEnd =
    pageData && pageData.totalItems > 0
      ? Math.min(pageData.totalItems, rangeStart + pageData.items.length - 1)
      : 0;

  return (
    <div className="library">
      <header className="library-header all-saves-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">Your library</p>
            {(platform === "all" || platform === "instagram") && (
              <ManualImportFreshness
                platform="instagram"
                variant="inline"
                platformPrefix="Instagram"
                onlyWhenAging={platform === "all"}
                onReimport={() => onOpenImport("instagram")}
              />
            )}
          </div>
          <h1>All saves</h1>
        </div>

        <div className="all-saves-controls">
          <div
            className="all-saves-platform-filters"
            role="group"
            aria-label="Filter by platform"
          >
            {platformFilters.map((filter) => {
              const active = platform === filter.id;
              const accessibleLabel = pageData
                ? `${filter.label} (${countFormatter.format(filter.count)})`
                : filter.label;
              return (
                <button
                  key={filter.id}
                  type="button"
                  data-slot="collection-item"
                  aria-pressed={active}
                  aria-label={filter.icon ? accessibleLabel : undefined}
                  title={filter.icon ? accessibleLabel : undefined}
                  onClick={() => handleSelectPlatform(filter.id)}
                  className={`all-saves-filter-pill${filter.icon ? " is-logo" : ""}${active ? " is-active" : ""}`}
                >
                  {filter.icon ? (
                    <PlatformIcon platform={filter.icon} />
                  ) : (
                    <span>{filter.label}</span>
                  )}
                  {pageData ? (
                    <span className="all-saves-filter-count">
                      {countFormatter.format(filter.count)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <form
            className="all-saves-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = searchInput.trim();
              setDebouncedQuery(trimmed);
              setPage(1);
              setPreviewIndex(null);
            }}
          >
            <span className="all-saves-search-icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <input
              ref={searchInputRef}
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  if (searchInput) {
                    setSearchInput("");
                    setDebouncedQuery("");
                    setPage(1);
                  } else {
                    event.currentTarget.blur();
                  }
                }
              }}
              placeholder="Search captions, creators, #tags, collections…"
              aria-label="Search across all saves"
              className="all-saves-search-input"
            />
            {searchInput ? (
              <button
                type="button"
                data-slot="button"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedQuery("");
                  setPage(1);
                  setPreviewIndex(null);
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="all-saves-search-clear"
              >
                <CloseIcon />
              </button>
            ) : (
              <kbd className="all-saves-search-kbd" aria-hidden="true">
                /
              </kbd>
            )}
          </form>
        </div>
      </header>

      <div ref={stageRef} className="viewer-stage all-saves-stage">
        {!pageData && isFetching ? (
          <div className="all-saves-empty" role="status" aria-live="polite">
            <Loader
              variant="dots"
              size={30}
              speed={1}
              label="Loading your saves…"
            />
            <p>Loading your library…</p>
          </div>
        ) : error ? (
          <div className="viewer-message viewer-error" role="alert">
            <p>{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Try again
            </Button>
          </div>
        ) : activeItems.length === 0 ? (
          hasActiveFilter ? (
            <div className="all-saves-empty">
              <h2>No matching saves</h2>
              <p>
                {debouncedQuery
                  ? `Nothing matched “${debouncedQuery}”${platform !== "all" ? ` in ${platformLabel(platform)}` : ""}.`
                  : `No saved posts found in ${platformLabel(platform as LibraryPlatform)}.`}
              </p>
              <div className="all-saves-empty-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClearFilters}
                >
                  Clear filters
                </Button>
                {platform !== "all" && counts.total > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleSelectPlatform("all")}
                  >
                    Show all {countFormatter.format(counts.total)} matches
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="all-saves-empty">
              <h2>Your library is empty</h2>
              <p>
                Import your Instagram export or connect X to bring all your
                saved posts into one searchable library.
              </p>
              <div className="all-saves-empty-actions">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onOpenImport()}
                  className="import-primary-button"
                >
                  Import &amp; sync
                </Button>
              </div>
            </div>
          )
        ) : (
          <div
            className={`all-saves-grid${isFetching ? " is-refreshing" : ""}`}
            aria-busy={isFetching}
          >
            {activeItems.map((item, index) => {
              const thumbnail = getPreviewThumbnail(item);
              const savedDate = formatSavedDate(item.saved_at);
              const authorLabel =
                item.owner_name ||
                (item.owner_username ? `@${item.owner_username}` : null) ||
                `${platformLabel(item.platform)} post`;
              const excerpt = item.caption || item.title;
              const visibleCollections = item.collections.slice(0, 2);
              const extraCollections =
                item.collections.length - visibleCollections.length;

              return (
                <article
                  key={item.id}
                  className="all-saves-card"
                  onClick={() => setPreviewIndex(index)}
                >
                  <div className="all-saves-card-top">
                    <span className="all-saves-platform-badge">
                      <PlatformIcon platform={item.platform} />
                      <span>{platformLabel(item.platform)}</span>
                    </span>
                    <div className="all-saves-card-top-right">
                      {savedDate ? (
                        <time
                          dateTime={item.saved_at ?? undefined}
                          className="all-saves-card-date"
                        >
                          {savedDate}
                        </time>
                      ) : null}
                      <a
                        href={item.canonical_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        aria-label={`Open original post on ${platformLabel(item.platform)}`}
                        title={`Open on ${platformLabel(item.platform)}`}
                        className="all-saves-card-external"
                      >
                        <ExternalLinkIcon />
                      </a>
                    </div>
                  </div>

                  {thumbnail ? (
                    <div className="all-saves-card-thumb">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={thumbnail.src}
                        alt={thumbnail.alt}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      {thumbnail.badge ? (
                        <span className="all-saves-card-thumb-badge">
                          {thumbnail.badge}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  <button
                    type="button"
                    data-slot="collection-item"
                    onClick={(event) => {
                      event.stopPropagation();
                      setPreviewIndex(index);
                    }}
                    className="all-saves-card-body"
                  >
                    <div className="all-saves-card-author-row">
                      <span className="all-saves-card-author">
                        {authorLabel}
                      </span>
                      {item.owner_username && item.owner_name ? (
                        <span className="all-saves-card-handle">
                          @{item.owner_username}
                        </span>
                      ) : null}
                    </div>

                    {excerpt ? (
                      <p className="all-saves-card-caption">{excerpt}</p>
                    ) : (
                      <p className="all-saves-card-caption is-empty">
                        No caption stored — open to view post.
                      </p>
                    )}
                  </button>

                  <div className="all-saves-card-footer">
                    <div className="all-saves-card-tags">
                      {visibleCollections.length > 0 ? (
                        <>
                          {visibleCollections.map((col) => (
                            <span
                              key={col.id}
                              className="all-saves-collection-chip"
                            >
                              {col.name}
                            </span>
                          ))}
                          {extraCollections > 0 ? (
                            <span className="all-saves-collection-chip is-muted">
                              +{extraCollections}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="all-saves-collection-chip is-muted">
                          Other
                        </span>
                      )}
                    </div>

                    {item.hashtags.length > 0 ? (
                      <span className="all-saves-card-hashtags">
                        {item.hashtags
                          .slice(0, 2)
                          .map((tag) => `#${tag}`)
                          .join(" ")}
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <footer className="library-footer all-saves-footer">
        <span className="library-footer-position">
          {pageData && pageData.totalItems > 0
            ? `Showing ${countFormatter.format(rangeStart)}–${countFormatter.format(rangeEnd)} of ${countFormatter.format(pageData.totalItems)} ${pageData.totalItems === 1 ? "save" : "saves"}${debouncedQuery ? ` matching “${debouncedQuery}”` : ""}`
            : isFetching
              ? "Searching your library…"
              : "No saves to display"}
        </span>

        {pageData && pageData.totalPages > 1 ? (
          <div className="all-saves-pagination">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={page <= 1 || isFetching}
              onClick={() => handlePageChange(page - 1)}
            >
              Previous
            </Button>
            <span className="all-saves-page-indicator">
              Page {countFormatter.format(pageData.page)} of{" "}
              {countFormatter.format(pageData.totalPages)}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={page >= pageData.totalPages || isFetching}
              onClick={() => handlePageChange(page + 1)}
            >
              Next
            </Button>
          </div>
        ) : (
          <span className="all-saves-footer-hint">
            Press <kbd>/</kbd> to search
          </span>
        )}
      </footer>

      {previewItem !== null && previewIndex !== null ? (
        <div
          className="all-saves-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Saved post preview"
          onClick={() => setPreviewIndex(null)}
        >
          <div
            className="all-saves-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="all-saves-modal-bar">
              <div className="all-saves-modal-meta">
                <button
                  type="button"
                  onClick={() => onOpenPlatform(previewItem.platform)}
                  className="all-saves-platform-badge is-clickable"
                  title={`Open ${platformLabel(previewItem.platform)} library`}
                >
                  <PlatformIcon platform={previewItem.platform} />
                  <span>{platformLabel(previewItem.platform)}</span>
                </button>
                <span className="all-saves-modal-position">
                  {countFormatter.format(previewIndex + 1)} of{" "}
                  {countFormatter.format(activeItems.length)} on this page
                </span>
                {previewItem.collections.length > 0 ? (
                  <div className="all-saves-modal-collections">
                    {previewItem.collections.map((col) => (
                      <span key={col.id} className="all-saves-collection-chip">
                        {col.name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="all-saves-collection-chip is-muted">
                    Other
                  </span>
                )}
              </div>

              <button
                type="button"
                data-slot="button"
                onClick={() => setPreviewIndex(null)}
                aria-label="Close post preview"
                className="all-saves-modal-close"
              >
                <CloseIcon />
              </button>
            </div>

            <div className="all-saves-modal-stage">
              <button
                type="button"
                data-slot="button"
                disabled={previewIndex <= 0}
                onClick={() =>
                  setPreviewIndex((idx) =>
                    idx !== null && idx > 0 ? idx - 1 : idx,
                  )
                }
                aria-label="Previous matching post"
                className="post-nav-button all-saves-modal-arrow"
              >
                <StepChevronIcon direction="previous" />
              </button>

              {previewItem.platform === "x" ? (
                <XPost key={previewItem.id} post={toXPost(previewItem)} />
              ) : (
                <InstagramPost
                  key={previewItem.id}
                  post={toInstagramPost(previewItem)}
                />
              )}

              <button
                type="button"
                data-slot="button"
                disabled={previewIndex >= activeItems.length - 1}
                onClick={() =>
                  setPreviewIndex((idx) =>
                    idx !== null && idx < activeItems.length - 1
                      ? idx + 1
                      : idx,
                  )
                }
                aria-label="Next matching post"
                className="post-nav-button all-saves-modal-arrow"
              >
                <StepChevronIcon direction="next" />
              </button>
            </div>

            <div className="all-saves-modal-mobile-nav">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={previewIndex <= 0}
                onClick={() =>
                  setPreviewIndex((idx) =>
                    idx !== null && idx > 0 ? idx - 1 : idx,
                  )
                }
                className="all-saves-modal-mobile-btn"
              >
                Previous
              </Button>
              <span className="all-saves-modal-mobile-count">
                {countFormatter.format(previewIndex + 1)} /{" "}
                {countFormatter.format(activeItems.length)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={previewIndex >= activeItems.length - 1}
                onClick={() =>
                  setPreviewIndex((idx) =>
                    idx !== null && idx < activeItems.length - 1
                      ? idx + 1
                      : idx,
                  )
                }
                className="all-saves-modal-mobile-btn"
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
