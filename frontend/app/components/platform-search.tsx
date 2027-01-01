"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  aiSearchSavedItems,
  listAllSavedItems,
  toInstagramPost,
  toPinterestPin,
  toTikTokVideo,
  toXPost,
  toYouTubeVideo,
  type AiSearchResult,
  type AllSavesItem,
  type AllSavesPage,
} from "../lib/all-saves-api";
import type { LibraryPlatform } from "../lib/saved-library-types";
import {
  AiSearchLimitBanner,
  AiSearchQuotaPill,
  classifyAiSearchError,
  useAiSearchQuota,
  type AiSearchErrorState,
  type AiSearchQuotaState,
} from "./billing-upgrade-prompt";
import { InstagramPost } from "./platforms/instagram-post";
import { PinterestPost } from "./platforms/pinterest-post";
import { PlatformIcon } from "./platforms/platform-icon";
import { TikTokPost } from "./platforms/tiktok-post";
import { XPost } from "./platforms/x-post";
import { YouTubePost } from "./platforms/youtube-post";

const PLATFORM_SEARCH_PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 220;

export type PlatformSearchMode = "keyword" | "ai";

interface PlatformCopy {
  label: string;
  itemPlural: string;
  keywordPlaceholder: string;
  aiPlaceholder: string;
}

const PLATFORM_COPY: Record<LibraryPlatform, PlatformCopy> = {
  instagram: {
    label: "Instagram",
    itemPlural: "Instagram saves",
    keywordPlaceholder: "Search Instagram captions, creators, #tags, collections…",
    aiPlaceholder: "Ask AI about your Instagram saves…",
  },
  x: {
    label: "X",
    itemPlural: "X bookmarks",
    keywordPlaceholder: "Search X bookmarks, @handles, #tags, folders…",
    aiPlaceholder: "Ask AI about your X bookmarks…",
  },
  youtube: {
    label: "YouTube",
    itemPlural: "YouTube videos",
    keywordPlaceholder: "Search YouTube titles, channels, playlists…",
    aiPlaceholder: "Ask AI about your YouTube playlists…",
  },
  pinterest: {
    label: "Pinterest",
    itemPlural: "Pinterest pins",
    keywordPlaceholder: "Search Pinterest titles, details, #tags, boards…",
    aiPlaceholder: "Ask AI about your Pinterest pins…",
  },
  tiktok: {
    label: "TikTok",
    itemPlural: "TikTok favorites",
    keywordPlaceholder: "Search TikTok captions, creators, #tags, collections…",
    aiPlaceholder: "Ask AI about your TikTok favorites…",
  },
};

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

function SparkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path d="M10 2.5 11.75 8.25 17.5 10l-5.75 1.75L10 17.5l-1.75-5.75L2.5 10l5.75-1.75L10 2.5Z" />
    </svg>
  );
}

function ArrowReturnIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 8h9" />
      <path d="m8.75 4.25 3.75 3.75-3.75 3.75" />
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
      <path d="M5 5l10 10M15 5 5 15" />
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

export interface PlatformSearchController {
  platform: LibraryPlatform;
  copy: PlatformCopy;
  searchMode: PlatformSearchMode;
  isAiMode: boolean;
  searchInput: string;
  debouncedQuery: string;
  isSearchActive: boolean;
  isShowingAiResults: boolean;
  page: number;
  pageData: AllSavesPage | null;
  isFetching: boolean;
  error: string | null;
  aiLoading: boolean;
  aiPendingQuery: string | null;
  aiResult: AiSearchResult | null;
  aiError: AiSearchErrorState | null;
  aiQuota: AiSearchQuotaState | null;
  activeItems: AllSavesItem[];
  aiReasonById: Map<string, string>;
  previewIndex: number | null;
  setSearchInput: (value: string) => void;
  setPreviewIndex: (
    next: number | null | ((current: number | null) => number | null),
  ) => void;
  handleToggleSearchMode: (nextMode: PlatformSearchMode) => void;
  handleSubmitSearch: (event: FormEvent<HTMLFormElement>) => void;
  handleSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  handleAskAiWithQuery: (query: string) => void;
  clearSearch: () => void;
  retryKeywordSearch: () => void;
  retryAiSearch: () => void;
  handlePageChange: (nextPage: number) => void;
}

/**
 * Provides strictly platform-scoped keyword and Gemini AI search for an individual
 * platform library route (`instagram`, `x`, `youtube`, `pinterest`).
 */
export function usePlatformSearch(
  platform: LibraryPlatform,
  accountId?: string | null,
): PlatformSearchController {
  const copy = PLATFORM_COPY[platform];
  const normalizedAccountId = accountId?.trim() || undefined;

  const [searchMode, setSearchMode] = useState<PlatformSearchMode>("keyword");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageData, setPageData] = useState<AllSavesPage | null>(null);
  const [resolvedRequestKey, setResolvedRequestKey] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiPendingQuery, setAiPendingQuery] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiSearchResult | null>(null);
  const [aiError, setAiError] = useState<AiSearchErrorState | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const {
    quota: aiQuota,
    applySearchUsage: applyAiSearchUsage,
    markExhausted: markAiQuotaExhausted,
  } = useAiSearchQuota(searchMode === "ai");

  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const isAiMode = searchMode === "ai";
  const isShowingAiResults = isAiMode && aiResult !== null;
  const keywordRequestKey =
    !isAiMode && debouncedQuery
      ? `${platform}:${normalizedAccountId ?? "main"}:${debouncedQuery}:${page}:${reloadNonce}`
      : null;
  const isFetching =
    keywordRequestKey !== null && resolvedRequestKey !== keywordRequestKey;
  const isSearchActive =
    (!isAiMode && debouncedQuery.length > 0) ||
    (isAiMode && (aiLoading || aiError !== null || aiResult !== null));

  const abortActiveAiSearch = useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      abortActiveAiSearch();
    };
  }, [abortActiveAiSearch]);

  // Clear active search state whenever the user switches between Main and Alt accounts
  // so results from the previous account never flash under the newly selected account.
  const prevAccountIdRef = useRef<string | undefined>(normalizedAccountId);
  useEffect(() => {
    if (prevAccountIdRef.current === normalizedAccountId) return;
    prevAccountIdRef.current = normalizedAccountId;
    abortActiveAiSearch();
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
    setPageData(null);
    setResolvedRequestKey(null);
    setError(null);
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiResult(null);
    setAiError(null);
    setPreviewIndex(null);
  }, [normalizedAccountId, abortActiveAiSearch]);

  // Debounce keyword search input (AI mode runs only on explicit submit).
  useEffect(() => {
    if (searchMode === "ai") return;
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
      setPreviewIndex(null);
      if (!trimmed) {
        setPageData(null);
        setError(null);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery, searchMode]);

  // Fetch platform-scoped keyword search results only when a query is active.
  useEffect(() => {
    if (!keywordRequestKey) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    listAllSavedItems({
      platform,
      accountId: normalizedAccountId,
      query: debouncedQuery,
      page,
      perPage: PLATFORM_SEARCH_PAGE_SIZE,
      signal: controller.signal,
    })
      .then((next) => {
        if (cancelled) return;
        setPageData(next);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setError(
          caught instanceof Error
            ? caught.message
            : `Could not search ${copy.itemPlural}.`,
        );
      })
      .finally(() => {
        if (!cancelled) {
          setResolvedRequestKey(keywordRequestKey);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    keywordRequestKey,
    platform,
    normalizedAccountId,
    debouncedQuery,
    page,
    copy.itemPlural,
  ]);

  const runAiSearch = useCallback(
    (queryToRun: string) => {
      const trimmed = queryToRun.trim();
      if (!trimmed) return;

      abortActiveAiSearch();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setAiLoading(true);
      setAiPendingQuery(trimmed);
      setAiError(null);
      setPreviewIndex(null);

      aiSearchSavedItems({
        query: trimmed,
        platform,
        accountId: normalizedAccountId,
        signal: controller.signal,
      })
        .then((result) => {
          if (controller.signal.aborted) return;
          setAiResult(result);
          applyAiSearchUsage(result);
          setAiError(null);
        })
        .catch((caught: unknown) => {
          if (controller.signal.aborted) return;
          setAiResult(null);
          const classified = classifyAiSearchError(caught);
          if (classified.isLimitReached) {
            markAiQuotaExhausted();
          }
          setAiError(classified);
        })
        .finally(() => {
          if (aiAbortRef.current === controller) {
            aiAbortRef.current = null;
          }
          if (!controller.signal.aborted) {
            setAiLoading(false);
            setAiPendingQuery(null);
          }
        });
    },
    [
      abortActiveAiSearch,
      applyAiSearchUsage,
      markAiQuotaExhausted,
      platform,
      normalizedAccountId,
    ],
  );

  const activeItems = useMemo<AllSavesItem[]>(() => {
    if (isShowingAiResults && aiResult) {
      return aiResult.matches.map((entry) => entry.item);
    }
    return pageData?.items ?? [];
  }, [isShowingAiResults, aiResult, pageData]);

  const aiReasonById = useMemo(() => {
    const map = new Map<string, string>();
    if (!aiResult) return map;
    for (const match of aiResult.matches) {
      map.set(match.item.id, match.reason);
    }
    return map;
  }, [aiResult]);

  // Modal keyboard stepping (Escape / ArrowLeft / ArrowRight).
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

  const handleToggleSearchMode = (nextMode: PlatformSearchMode) => {
    if (nextMode === searchMode) {
      return;
    }

    setPreviewIndex(null);
    if (nextMode === "ai") {
      setSearchMode("ai");
      setDebouncedQuery("");
      setPage(1);
      const trimmed = searchInput.trim();
      if (trimmed) {
        runAiSearch(trimmed);
      } else {
        setAiResult(null);
        setAiError(null);
      }
      return;
    }

    abortActiveAiSearch();
    setSearchMode("keyword");
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiResult(null);
    setAiError(null);
    setDebouncedQuery(searchInput.trim());
    setPage(1);
  };

  const handleSubmitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (isAiMode) {
      if (trimmed) {
        runAiSearch(trimmed);
      }
      return;
    }
    setDebouncedQuery(trimmed);
    setPage(1);
    setPreviewIndex(null);
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      if (searchInput || isSearchActive) {
        event.preventDefault();
        clearSearch();
      } else {
        event.currentTarget.blur();
      }
    }
  };

  const handleAskAiWithQuery = (queryToAsk: string) => {
    const trimmed = queryToAsk.trim();
    if (!trimmed) return;
    setSearchInput(trimmed);
    setSearchMode("ai");
    setDebouncedQuery("");
    setPage(1);
    runAiSearch(trimmed);
  };

  const clearSearch = useCallback(() => {
    abortActiveAiSearch();
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
    setPageData(null);
    setResolvedRequestKey(null);
    setError(null);
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiResult(null);
    setAiError(null);
    setPreviewIndex(null);
  }, [abortActiveAiSearch]);

  const handlePageChange = (nextPage: number) => {
    if (!pageData) return;
    const bounded = Math.max(1, Math.min(pageData.totalPages, nextPage));
    if (bounded === page) return;
    setPage(bounded);
    setPreviewIndex(null);
  };

  return {
    platform,
    copy,
    searchMode,
    isAiMode,
    searchInput,
    debouncedQuery,
    isSearchActive,
    isShowingAiResults,
    page,
    pageData,
    isFetching,
    error,
    aiLoading,
    aiPendingQuery,
    aiResult,
    aiError,
    aiQuota,
    activeItems,
    aiReasonById,
    previewIndex,
    setSearchInput,
    setPreviewIndex,
    handleToggleSearchMode,
    handleSubmitSearch,
    handleSearchKeyDown,
    handleAskAiWithQuery,
    clearSearch,
    retryKeywordSearch: () => setReloadNonce((n) => n + 1),
    retryAiSearch: () => {
      if (searchInput.trim()) {
        runAiSearch(searchInput);
      }
    },
    handlePageChange,
  };
}

/**
 * Compact `Search | AI` toolbar placed inside each platform library so users can search
 * strictly within that platform without leaving their route.
 */
export function PlatformSearchBar({
  search,
}: {
  search: PlatformSearchController;
}) {
  const {
    copy,
    isAiMode,
    searchInput,
    isSearchActive,
    aiLoading,
    aiQuota,
    previewIndex,
  } = search;
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Press `/` anywhere outside a form field to focus the active platform's search input.
  useEffect(() => {
    const handleSlashShortcut = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        previewIndex !== null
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
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", handleSlashShortcut);
    return () => window.removeEventListener("keydown", handleSlashShortcut);
  }, [previewIndex]);

  const handleModeClick = (nextMode: PlatformSearchMode) => {
    search.handleToggleSearchMode(nextMode);
    if (nextMode === "keyword" || !searchInput.trim()) {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  return (
    <div className="platform-search-strip">
      <div className="all-saves-search-group platform-search-group">
        <div
          className="all-saves-search-mode"
          role="group"
          aria-label="Search mode"
        >
          <button
            type="button"
            data-slot="collection-item"
            aria-pressed={!isAiMode}
            onClick={() => handleModeClick("keyword")}
            className={`all-saves-mode-pill${!isAiMode ? " is-active" : ""}`}
          >
            <SearchIcon />
            <span>Search</span>
          </button>
          <button
            type="button"
            data-slot="collection-item"
            aria-pressed={isAiMode}
            title={`Context-aware AI search across your ${copy.itemPlural}`}
            onClick={() => handleModeClick("ai")}
            className={`all-saves-mode-pill${isAiMode ? " is-active" : ""}`}
          >
            <SparkIcon />
            <span>AI</span>
          </button>
        </div>

        <form
          className={`all-saves-search${isAiMode ? " is-ai-mode" : ""}`}
          role="search"
          onSubmit={search.handleSubmitSearch}
        >
          <span className="all-saves-search-icon" aria-hidden="true">
            {isAiMode ? <SparkIcon /> : <SearchIcon />}
          </span>
          <input
            ref={inputRef}
            type="search"
            value={searchInput}
            onChange={(event) => search.setSearchInput(event.target.value)}
            onKeyDown={search.handleSearchKeyDown}
            placeholder={isAiMode ? copy.aiPlaceholder : copy.keywordPlaceholder}
            aria-label={
              isAiMode
                ? `Ask AI across your ${copy.itemPlural}`
                : `Search across your ${copy.itemPlural}`
            }
            className="all-saves-search-input"
          />
          <div className="all-saves-search-actions">
            {searchInput ? (
              <button
                type="button"
                onClick={search.clearSearch}
                aria-label="Clear search"
                className="all-saves-search-clear"
              >
                <CloseIcon />
              </button>
            ) : !isAiMode ? (
              <kbd
                className="all-saves-search-kbd"
                title={`Press / to search ${copy.itemPlural}`}
              >
                /
              </kbd>
            ) : null}

            {isAiMode ? (
              <button
                type="submit"
                disabled={aiLoading || searchInput.trim().length === 0}
                aria-label={`Ask AI about ${copy.itemPlural}`}
                title="Run AI search (Enter)"
                className="all-saves-ai-submit"
              >
                <ArrowReturnIcon />
              </button>
            ) : null}
          </div>
        </form>

        {isAiMode && !isSearchActive && <AiSearchQuotaPill quota={aiQuota} />}

        {isSearchActive && (
          <button
            type="button"
            onClick={search.clearSearch}
            className="platform-search-back-link"
          >
            Back to viewer
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Platform-scoped search results grid, Gemini AI summary card, and full-screen post preview
 * modal rendered in place of `<SavedPostViewer />` while a search is active.
 */
export function PlatformSearchResults({
  search,
}: {
  search: PlatformSearchController;
}) {
  const {
    platform,
    copy,
    isAiMode,
    isShowingAiResults,
    aiLoading,
    aiPendingQuery,
    aiResult,
    aiError,
    aiQuota,
    pageData,
    isFetching,
    error,
    debouncedQuery,
    searchInput,
    activeItems,
    aiReasonById,
    previewIndex,
    page,
  } = search;

  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    stageRef.current?.scrollTo({ top: 0 });
  }, [page, aiResult]);

  const countFormatter = new Intl.NumberFormat();
  const previewItem =
    previewIndex !== null && previewIndex < activeItems.length
      ? activeItems[previewIndex]
      : null;

  return (
    <>
      <div className="viewer-stage all-saves-stage" ref={stageRef}>
        {isAiMode && (aiLoading || aiError || aiResult) ? (
          <section
            className={`all-saves-ai-panel${aiError && !aiError.isLimitReached ? " is-error" : ""}`}
            aria-label={`${copy.label} AI search answer`}
            aria-live="polite"
          >
            <div className="all-saves-ai-panel-head">
              <div className="all-saves-ai-panel-meta">
                <span className="all-saves-ai-badge">
                  <SparkIcon />
                  <span>{copy.label} AI search</span>
                </span>
                {aiResult && !aiLoading ? (
                  <span className="all-saves-ai-scope">
                    {countFormatter.format(activeItems.length)}{" "}
                    {activeItems.length === 1 ? "match" : "matches"} · searched{" "}
                    {countFormatter.format(aiResult.searchedCount)}{" "}
                    {aiResult.searchedCount === 1
                      ? `${copy.label} save`
                      : copy.itemPlural}
                  </span>
                ) : null}
                <AiSearchQuotaPill quota={aiQuota} />
              </div>

              <div className="all-saves-ai-panel-actions">
                <button
                  type="button"
                  onClick={search.clearSearch}
                  className="all-saves-ai-link"
                >
                  Exit search
                </button>
              </div>
            </div>

            {aiLoading ? (
              <div className="all-saves-ai-loading" role="status">
                <Loader
                  variant="dots"
                  size={20}
                  speed={1}
                  label={`Running AI search across ${copy.itemPlural}…`}
                />
                <span>
                  Searching your {copy.itemPlural} for “
                  {aiPendingQuery ?? searchInput.trim()}”…
                </span>
              </div>
            ) : aiError ? (
              aiError.isLimitReached ? (
                <AiSearchLimitBanner error={aiError} />
              ) : (
                <div className="all-saves-ai-error">
                  <p>{aiError.message}</p>
                  {searchInput.trim() ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={search.retryAiSearch}
                    >
                      Try again
                    </Button>
                  ) : null}
                </div>
              )
            ) : aiResult ? (
              <p className="all-saves-ai-answer">{aiResult.answer}</p>
            ) : null}
          </section>
        ) : null}

        {!pageData && isFetching && !isShowingAiResults ? (
          <div className="all-saves-empty" role="status" aria-live="polite">
            <Loader
              variant="dots"
              size={30}
              speed={1}
              label={`Searching ${copy.itemPlural}…`}
            />
            <p>Searching your {copy.itemPlural}…</p>
          </div>
        ) : error && !isShowingAiResults ? (
          <div className="viewer-message viewer-error" role="alert">
            <p>{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={search.retryKeywordSearch}
            >
              Try again
            </Button>
          </div>
        ) : activeItems.length === 0 ? (
          isShowingAiResults && aiResult ? (
            aiResult.totalCount === 0 ? (
              <div className="all-saves-empty">
                <h2>No {copy.itemPlural} yet</h2>
                <p>
                  Import or sync your {copy.itemPlural} first, then ask AI
                  questions across them.
                </p>
                <div className="all-saves-empty-actions">
                  <Link
                    href={`/library?view=import&platform=${platform}`}
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import &amp; sync
                  </Link>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={search.clearSearch}
                  >
                    Back to viewer
                  </Button>
                </div>
              </div>
            ) : (
              <div className="all-saves-empty">
                <h2>No matching {copy.itemPlural} found</h2>
                <p>
                  Try rephrasing your question or switch back to keyword search.
                </p>
                <div className="all-saves-empty-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => search.handleToggleSearchMode("keyword")}
                  >
                    Switch to keyword search
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={search.clearSearch}
                  >
                    Back to viewer
                  </Button>
                </div>
              </div>
            )
          ) : !aiLoading ? (
            <div className="all-saves-empty">
              <h2>No matching {copy.itemPlural}</h2>
              <p>
                Nothing matched “{debouncedQuery}” in your {copy.itemPlural}.
              </p>
              <div className="all-saves-empty-actions">
                {debouncedQuery ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => search.handleAskAiWithQuery(debouncedQuery)}
                    className="import-primary-button"
                  >
                    Ask AI instead
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={search.clearSearch}
                >
                  Back to viewer
                </Button>
              </div>
            </div>
          ) : null
        ) : (
          <div
            className={`all-saves-grid${(isFetching && !isShowingAiResults) || aiLoading ? " is-refreshing" : ""}`}
            aria-busy={(isFetching && !isShowingAiResults) || aiLoading}
          >
            {activeItems.map((item, index) => {
              const thumbnail = getPreviewThumbnail(item);
              const savedDate = formatSavedDate(item.saved_at);
              const authorLabel =
                item.owner_name ||
                (item.owner_username ? `@${item.owner_username}` : null) ||
                `${copy.label} save`;
              const excerpt = item.caption || item.title;
              const aiReason = aiReasonById.get(item.id) ?? null;
              const visibleCollections = item.collections.slice(0, 2);
              const extraCollections =
                item.collections.length - visibleCollections.length;
              const isPrivatePin =
                item.platform === "pinterest" &&
                item.raw_data?.is_private === true;
              const isUnavailablePin =
                item.platform === "pinterest" &&
                item.raw_data?.alive === false;

              return (
                <article
                  key={item.id}
                  className="all-saves-card"
                  onClick={() => search.setPreviewIndex(index)}
                >
                  <div className="all-saves-card-top">
                    <div className="all-saves-card-badges">
                      <span className="all-saves-platform-badge">
                        <PlatformIcon platform={item.platform} />
                        <span>{copy.label}</span>
                      </span>
                      {isPrivatePin && (
                        <span className="pinterest-status-badge is-secret">
                          Secret
                        </span>
                      )}
                      {isUnavailablePin && (
                        <span className="pinterest-status-badge is-unavailable">
                          Unavailable
                        </span>
                      )}
                    </div>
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
                        aria-label={`Open original post on ${copy.label}`}
                        title={`Open on ${copy.label}`}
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
                      search.setPreviewIndex(index);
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

                    {aiReason ? (
                      <p className="all-saves-card-ai-reason">
                        <span
                          className="all-saves-card-ai-dot"
                          aria-hidden="true"
                        />
                        <span>{aiReason}</span>
                      </p>
                    ) : null}
                  </button>

                  <div className="all-saves-card-footer">
                    <div className="all-saves-card-tags">
                      {visibleCollections.length > 0 ? (
                        <>
                          {visibleCollections.map((collection) => (
                            <span
                              key={collection.id}
                              className="all-saves-collection-chip"
                            >
                              {collection.name}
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

      {previewItem && previewIndex !== null && (
        <div
          className="all-saves-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${copy.label} search preview`}
          onClick={() => search.setPreviewIndex(null)}
        >
          <div
            className="all-saves-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="all-saves-modal-bar">
              <div className="all-saves-modal-meta">
                <span className="all-saves-platform-badge">
                  <PlatformIcon platform={previewItem.platform} />
                  <span>{copy.label}</span>
                </span>
                <span className="all-saves-modal-position">
                  {countFormatter.format(previewIndex + 1)} of{" "}
                  {countFormatter.format(activeItems.length)}
                </span>
                {previewItem.collections.length > 0 ? (
                  <div className="all-saves-modal-collections">
                    {previewItem.collections.map((collection) => (
                      <span
                        key={collection.id}
                        className="all-saves-collection-chip"
                      >
                        {collection.name}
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
                onClick={() => search.setPreviewIndex(null)}
                aria-label="Close preview"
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
                  search.setPreviewIndex((idx) =>
                    idx !== null && idx > 0 ? idx - 1 : idx,
                  )
                }
                aria-label="Previous matching save"
                className="post-nav-button all-saves-modal-arrow"
              >
                <StepChevronIcon direction="previous" />
              </button>

              {previewItem.platform === "x" ? (
                <XPost key={previewItem.id} post={toXPost(previewItem)} />
              ) : previewItem.platform === "youtube" ? (
                <YouTubePost
                  key={previewItem.id}
                  post={toYouTubeVideo(previewItem)}
                />
              ) : previewItem.platform === "pinterest" ? (
                <PinterestPost
                  key={previewItem.id}
                  post={toPinterestPin(previewItem)}
                />
              ) : previewItem.platform === "tiktok" ? (
                <TikTokPost
                  key={previewItem.id}
                  post={toTikTokVideo(previewItem)}
                />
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
                  search.setPreviewIndex((idx) =>
                    idx !== null && idx < activeItems.length - 1
                      ? idx + 1
                      : idx,
                  )
                }
                aria-label="Next matching save"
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
                  search.setPreviewIndex((idx) =>
                    idx !== null && idx > 0 ? idx - 1 : idx,
                  )
                }
                className="all-saves-modal-mobile-btn"
              >
                Previous
              </Button>
              <span className="all-saves-modal-mobile-count">
                {countFormatter.format(previewIndex + 1)} of{" "}
                {countFormatter.format(activeItems.length)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={previewIndex >= activeItems.length - 1}
                onClick={() =>
                  search.setPreviewIndex((idx) =>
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
      )}
    </>
  );
}

/**
 * Search-mode footer showing match counts and pagination while a platform search is active.
 */
export function PlatformSearchFooter({
  search,
}: {
  search: PlatformSearchController;
}) {
  const { copy, isShowingAiResults, aiLoading, pageData, activeItems, debouncedQuery } =
    search;
  const countFormatter = new Intl.NumberFormat();
  const rangeStart =
    pageData && pageData.totalItems > 0
      ? (pageData.page - 1) * pageData.perPage + 1
      : 0;
  const rangeEnd =
    pageData && pageData.totalItems > 0
      ? Math.min(pageData.totalItems, rangeStart + pageData.items.length - 1)
      : 0;

  return (
    <footer className="library-footer all-saves-footer">
      <span className="library-footer-position">
        {isShowingAiResults
          ? activeItems.length > 0
            ? `${countFormatter.format(activeItems.length)} AI ${activeItems.length === 1 ? "match" : "matches"} in ${copy.itemPlural}`
            : `No AI matches in ${copy.itemPlural}`
          : aiLoading
            ? `Searching ${copy.itemPlural} with AI…`
            : pageData
              ? pageData.totalItems > 0
                ? `Showing ${countFormatter.format(rangeStart)}–${countFormatter.format(rangeEnd)} of ${countFormatter.format(pageData.totalItems)} ${copy.itemPlural} for “${debouncedQuery}”`
                : `0 ${copy.itemPlural} matched “${debouncedQuery}”`
              : `Searching ${copy.itemPlural}…`}
      </span>

      {!isShowingAiResults && pageData && pageData.totalPages > 1 ? (
        <div className="all-saves-pagination">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={pageData.page <= 1}
            onClick={() => search.handlePageChange(pageData.page - 1)}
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
            disabled={pageData.page >= pageData.totalPages}
            onClick={() => search.handlePageChange(pageData.page + 1)}
          >
            Next
          </Button>
        </div>
      ) : (
        <span className="all-saves-footer-hint">
          Press <kbd>/</kbd> to search · <kbd>Esc</kbd> to return
        </span>
      )}
    </footer>
  );
}
