"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  type AllSavesPage,
  type PlatformFilter,
} from "../lib/all-saves-api";
import { usePlatformAccounts } from "../hooks/use-platform-accounts";
import type { AccountSlot, LibraryPlatform } from "../lib/saved-library-types";
import {
  AllSavesCardPreview,
  hasInlineTikTokPreview,
} from "./all-saves-card-preview";
import {
  AiSearchLimitBanner,
  AiSearchQuotaPill,
  classifyAiSearchError,
  useAiSearchQuota,
  type AiSearchErrorState,
} from "./billing-upgrade-prompt";
import { ManualImportFreshness } from "./manual-import-freshness";
import { AccountSlotSwitcher } from "./platform-account-switcher";
import { InstagramPost } from "./platforms/instagram-post";
import { PinterestPost } from "./platforms/pinterest-post";
import { PlatformIcon } from "./platforms/platform-icon";
import { TikTokPost } from "./platforms/tiktok-post";
import { XPost } from "./platforms/x-post";
import { YouTubePost } from "./platforms/youtube-post";

const ALL_SAVES_PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 220;

type SearchMode = "keyword" | "ai";

interface AiSearchSnapshot {
  result: AiSearchResult;
  searchedPlatform: PlatformFilter;
  searchedAccountSlot: AccountSlot;
}

interface AllSavesLibraryProps {
  onOpenImport: (platform?: LibraryPlatform, accountId?: string | null) => void;
  onOpenPlatform: (platform: LibraryPlatform, accountId?: string | null) => void;
}

function platformLabel(platform: LibraryPlatform): string {
  switch (platform) {
    case "instagram":
      return "Instagram";
    case "x":
      return "X";
    case "youtube":
      return "YouTube";
    case "pinterest":
      return "Pinterest";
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
  const { accounts: allAccounts, hasAnyAlt } = usePlatformAccounts();
  const [accountSlot, setAccountSlot] = useState<AccountSlot>("main");
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [searchMode, setSearchMode] = useState<SearchMode>("keyword");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const effectiveAccountSlot: AccountSlot = hasAnyAlt ? accountSlot : "main";

  const altAccountByPlatform = useMemo(() => {
    const map = new Map<LibraryPlatform, { id: string; label: string }>();
    for (const account of allAccounts) {
      if (account.slot === "alt") {
        map.set(account.platform, { id: account.id, label: account.label });
      }
    }
    return map;
  }, [allAccounts]);

  const mainAccountByPlatform = useMemo(() => {
    const map = new Map<LibraryPlatform, { id: string; label: string }>();
    for (const account of allAccounts) {
      if (account.slot === "main") {
        map.set(account.platform, { id: account.id, label: account.label });
      }
    }
    return map;
  }, [allAccounts]);

  const slotMainLabel =
    platform !== "all"
      ? (mainAccountByPlatform.get(platform)?.label ?? "Main")
      : "Main";
  const slotAltLabel =
    platform !== "all"
      ? (altAccountByPlatform.get(platform)?.label ?? "Alt")
      : "Alt";

  const [result, setResult] = useState<{
    key: string;
    data: AllSavesPage;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const [aiSnapshot, setAiSnapshot] = useState<AiSearchSnapshot | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiPendingQuery, setAiPendingQuery] = useState<string | null>(null);
  const [aiError, setAiError] = useState<AiSearchErrorState | null>(null);

  const {
    quota: aiQuota,
    applySearchUsage: applyAiSearchUsage,
    markExhausted: markAiQuotaExhausted,
  } = useAiSearchQuota(searchMode === "ai");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(), []);

  const abortActiveAiSearch = useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
  }, []);

  useEffect(() => abortActiveAiSearch, [abortActiveAiSearch]);

  const runAiSearch = useCallback(
    (
      rawQuery: string,
      targetPlatform: PlatformFilter,
      targetSlot: AccountSlot = effectiveAccountSlot,
    ) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        abortActiveAiSearch();
        setAiLoading(false);
        setAiPendingQuery(null);
        setAiSnapshot(null);
        setAiError(null);
        setPreviewIndex(null);
        return;
      }

      abortActiveAiSearch();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setAiLoading(true);
      setAiPendingQuery(trimmed);
      setAiError(null);
      setPreviewIndex(null);

      aiSearchSavedItems({
        query: trimmed,
        platform: targetPlatform,
        accountSlot: targetSlot,
        signal: controller.signal,
      })
        .then((data) => {
          if (controller.signal.aborted) return;
          aiAbortRef.current = null;
          setAiSnapshot({
            result: data,
            searchedPlatform: targetPlatform,
            searchedAccountSlot: targetSlot,
          });
          applyAiSearchUsage(data);
          setAiLoading(false);
          setAiPendingQuery(null);
          setAiError(null);
          stageRef.current?.scrollTo({ top: 0 });
        })
        .catch((caught: unknown) => {
          if (controller.signal.aborted) return;
          aiAbortRef.current = null;
          setAiLoading(false);
          setAiPendingQuery(null);
          const classified = classifyAiSearchError(caught);
          if (classified.isLimitReached) {
            markAiQuotaExhausted();
          }
          setAiError(classified);
        });
    },
    [
      abortActiveAiSearch,
      applyAiSearchUsage,
      effectiveAccountSlot,
      markAiQuotaExhausted,
    ],
  );

  useEffect(() => {
    if (searchMode !== "keyword") return;
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
      setPreviewIndex(null);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery, searchMode]);

  const requestKey = `${effectiveAccountSlot}|${platform}|${debouncedQuery}|${page}|${reloadNonce}`;
  const isFetching =
    result?.key !== requestKey && errorState?.key !== requestKey;
  const pageData = result?.data ?? null;
  const error =
    errorState?.key === requestKey ? errorState.message : null;
  const isAiMode = searchMode === "ai";
  const isShowingAiResults = isAiMode && aiSnapshot !== null;
  const isShowingAiPanel =
    isAiMode && (aiLoading || aiSnapshot !== null || aiError !== null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    listAllSavedItems({
      platform,
      accountSlot: effectiveAccountSlot,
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
  }, [effectiveAccountSlot, platform, debouncedQuery, page, requestKey]);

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

  const aiVisibleMatches = useMemo(() => {
    if (!aiSnapshot) return [];
    if (aiSnapshot.searchedPlatform === "all" && platform !== "all") {
      return aiSnapshot.result.matches.filter(
        (match) => match.item.platform === platform,
      );
    }
    return aiSnapshot.result.matches;
  }, [aiSnapshot, platform]);

  const aiReasonById = useMemo(() => {
    const map = new Map<string, string>();
    if (!isShowingAiResults) return map;
    for (const match of aiVisibleMatches) {
      map.set(match.item.id, match.reason);
    }
    return map;
  }, [isShowingAiResults, aiVisibleMatches]);

  const activeItems = useMemo(
    () =>
      isShowingAiResults
        ? aiVisibleMatches.map((match) => match.item)
        : (pageData?.items ?? []),
    [isShowingAiResults, aiVisibleMatches, pageData?.items],
  );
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

  const handleSelectAccountSlot = (nextSlot: AccountSlot) => {
    if (nextSlot === effectiveAccountSlot) return;
    abortActiveAiSearch();
    setAccountSlot(nextSlot);
    setPage(1);
    setPreviewIndex(null);
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiSnapshot(null);
    setAiError(null);
    stageRef.current?.scrollTo({ top: 0 });
  };

  const resolvePlatformAccountIdForNavigation = (
    targetPlatform: LibraryPlatform,
  ): string | null => {
    if (effectiveAccountSlot === "alt") {
      return altAccountByPlatform.get(targetPlatform)?.id ?? null;
    }
    return null;
  };

  const handleSelectPlatform = (next: PlatformFilter) => {
    if (next === platform) return;
    setPlatform(next);
    setPage(1);
    setPreviewIndex(null);
    stageRef.current?.scrollTo({ top: 0 });

    // If an AI search was scoped to a specific platform, re-run against the new platform;
    // searches run on "all" filter client-side without another Gemini request.
    if (isAiMode && aiSnapshot && aiSnapshot.searchedPlatform !== "all") {
      runAiSearch(aiSnapshot.result.query, next);
    } else if (isAiMode && aiLoading && aiPendingQuery) {
      runAiSearch(aiPendingQuery, next);
    }
  };

  const handleToggleSearchMode = (nextMode: SearchMode) => {
    if (nextMode === searchMode) {
      searchInputRef.current?.focus();
      return;
    }

    setPreviewIndex(null);
    if (nextMode === "ai") {
      setSearchMode("ai");
      setDebouncedQuery("");
      setPage(1);
      const trimmed = searchInput.trim();
      if (trimmed) {
        runAiSearch(trimmed, platform);
      } else {
        setAiSnapshot(null);
        setAiError(null);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      }
      return;
    }

    abortActiveAiSearch();
    setSearchMode("keyword");
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiSnapshot(null);
    setAiError(null);
    setDebouncedQuery(searchInput.trim());
    setPage(1);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const handleAskAiWithQuery = (queryToAsk: string) => {
    const trimmed = queryToAsk.trim();
    if (!trimmed) return;
    setSearchInput(trimmed);
    setSearchMode("ai");
    setDebouncedQuery("");
    setPage(1);
    runAiSearch(trimmed, platform);
  };

  const handleClearSearch = () => {
    abortActiveAiSearch();
    setSearchInput("");
    setDebouncedQuery("");
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiSnapshot(null);
    setAiError(null);
    setPage(1);
    setPreviewIndex(null);
    searchInputRef.current?.focus();
  };

  const handleClearFilters = () => {
    abortActiveAiSearch();
    setSearchInput("");
    setDebouncedQuery("");
    setAiLoading(false);
    setAiPendingQuery(null);
    setAiSnapshot(null);
    setAiError(null);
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

  const isScopedAiSearch =
    isShowingAiResults && aiSnapshot.searchedPlatform !== "all";
  const counts = isShowingAiResults
    ? aiSnapshot.result.counts
    : (pageData?.counts ?? {
        total: 0,
        instagram: 0,
        x: 0,
        youtube: 0,
        pinterest: 0,
        tiktok: 0,
      });

  // When an AI search was scoped to a single platform (e.g. X), show the AI match
  // count on that platform and hide counts on unsearched platforms so stale library
  // totals aren't mixed with match counts (and unsearched platforms don't show fake 0s).
  const countForPill = (id: PlatformFilter): number | null => {
    if (isScopedAiSearch) {
      if (id === "all" || id !== aiSnapshot.searchedPlatform) return null;
      return counts[id];
    }
    if (!isShowingAiResults && !pageData) return null;
    return id === "all" ? counts.total : counts[id];
  };

  const platformFilters: {
    id: PlatformFilter;
    label: string;
    count: number | null;
    icon?: LibraryPlatform;
  }[] = [
    { id: "all", label: "All", count: countForPill("all") },
    {
      id: "instagram",
      label: "Instagram",
      count: countForPill("instagram"),
      icon: "instagram",
    },
    { id: "x", label: "X", count: countForPill("x"), icon: "x" },
    {
      id: "youtube",
      label: "YouTube",
      count: countForPill("youtube"),
      icon: "youtube",
    },
    {
      id: "pinterest",
      label: "Pinterest",
      count: countForPill("pinterest"),
      icon: "pinterest",
    },
    {
      id: "tiktok",
      label: "TikTok",
      count: countForPill("tiktok"),
      icon: "tiktok",
    },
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
            <p className="section-label">
              {effectiveAccountSlot === "alt"
                ? `Your library · ${slotAltLabel}`
                : "Your library"}
            </p>
            {(platform === "all" || platform === "instagram") &&
              (effectiveAccountSlot === "main" ||
                altAccountByPlatform.has("instagram")) && (
                <ManualImportFreshness
                  platform="instagram"
                  accountId={
                    effectiveAccountSlot === "alt"
                      ? altAccountByPlatform.get("instagram")?.id
                      : undefined
                  }
                  variant="inline"
                  platformPrefix="Instagram"
                  onlyWhenAging={platform === "all"}
                  onReimport={() =>
                    onOpenImport(
                      "instagram",
                      resolvePlatformAccountIdForNavigation("instagram"),
                    )
                  }
                />
              )}
            {(platform === "all" || platform === "youtube") &&
              (effectiveAccountSlot === "main" ||
                altAccountByPlatform.has("youtube")) && (
                <ManualImportFreshness
                  platform="youtube"
                  accountId={
                    effectiveAccountSlot === "alt"
                      ? altAccountByPlatform.get("youtube")?.id
                      : undefined
                  }
                  variant="inline"
                  platformPrefix="YouTube"
                  onlyWhenAging={platform === "all"}
                  onReimport={() =>
                    onOpenImport(
                      "youtube",
                      resolvePlatformAccountIdForNavigation("youtube"),
                    )
                  }
                />
              )}
            {(platform === "all" || platform === "pinterest") &&
              (effectiveAccountSlot === "main" ||
                altAccountByPlatform.has("pinterest")) && (
                <ManualImportFreshness
                  platform="pinterest"
                  accountId={
                    effectiveAccountSlot === "alt"
                      ? altAccountByPlatform.get("pinterest")?.id
                      : undefined
                  }
                  variant="inline"
                  platformPrefix="Pinterest"
                  onlyWhenAging={platform === "all"}
                  onReimport={() =>
                    onOpenImport(
                      "pinterest",
                      resolvePlatformAccountIdForNavigation("pinterest"),
                    )
                  }
                />
              )}
            {(platform === "all" || platform === "tiktok") &&
              (effectiveAccountSlot === "main" ||
                altAccountByPlatform.has("tiktok")) && (
                <ManualImportFreshness
                  platform="tiktok"
                  accountId={
                    effectiveAccountSlot === "alt"
                      ? altAccountByPlatform.get("tiktok")?.id
                      : undefined
                  }
                  variant="inline"
                  platformPrefix="TikTok"
                  onlyWhenAging={platform === "all"}
                  onReimport={() =>
                    onOpenImport(
                      "tiktok",
                      resolvePlatformAccountIdForNavigation("tiktok"),
                    )
                  }
                />
              )}
          </div>
          <h1>All saves</h1>
        </div>

        <div className="all-saves-controls">
          {hasAnyAlt ? (
            <AccountSlotSwitcher
              value={effectiveAccountSlot}
              mainLabel={slotMainLabel}
              altLabel={slotAltLabel}
              onChange={handleSelectAccountSlot}
            />
          ) : null}

          <div
            className="all-saves-platform-filters"
            role="group"
            aria-label="Filter by platform"
          >
            {platformFilters.map((filter) => {
              const active = platform === filter.id;
              const accessibleLabel =
                filter.count !== null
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
                  {filter.count !== null ? (
                    <span className="all-saves-filter-count">
                      {countFormatter.format(filter.count)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="all-saves-search-group">
            <div
              className="all-saves-search-mode"
              role="group"
              aria-label="Search mode"
            >
              <button
                type="button"
                data-slot="collection-item"
                aria-pressed={!isAiMode}
                onClick={() => handleToggleSearchMode("keyword")}
                className={`all-saves-mode-pill${!isAiMode ? " is-active" : ""}`}
              >
                <SearchIcon />
                <span>Search</span>
              </button>
              <button
                type="button"
                data-slot="collection-item"
                aria-pressed={isAiMode}
                title={
                  pageData?.aiSearchEnabled === false
                    ? "AI search (add GEMINI_API_KEY in backend/.env)"
                    : "Context-aware AI search across your saves"
                }
                onClick={() => handleToggleSearchMode("ai")}
                className={`all-saves-mode-pill${isAiMode ? " is-active" : ""}`}
              >
                <SparkIcon />
                <span>AI</span>
              </button>
            </div>

            <form
              className={`all-saves-search${isAiMode ? " is-ai-mode" : ""}`}
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                const trimmed = searchInput.trim();
                if (isAiMode) {
                  runAiSearch(trimmed, platform);
                } else {
                  setDebouncedQuery(trimmed);
                  setPage(1);
                  setPreviewIndex(null);
                }
              }}
            >
              <span className="all-saves-search-icon" aria-hidden="true">
                {isAiMode ? <SparkIcon /> : <SearchIcon />}
              </span>
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    if (searchInput || isShowingAiPanel) {
                      handleClearSearch();
                    } else if (isAiMode) {
                      handleToggleSearchMode("keyword");
                    } else {
                      event.currentTarget.blur();
                    }
                  }
                }}
                placeholder={
                  isAiMode
                    ? "Ask your saves — e.g. any good UI framework?"
                    : "Search captions, creators, #tags, collections…"
                }
                aria-label={
                  isAiMode
                    ? "Ask AI across all saves"
                    : "Search across all saves"
                }
                className="all-saves-search-input"
              />
              <div className="all-saves-search-actions">
                {searchInput ? (
                  <button
                    type="button"
                    data-slot="button"
                    onClick={handleClearSearch}
                    aria-label="Clear search"
                    className="all-saves-search-clear"
                  >
                    <CloseIcon />
                  </button>
                ) : !isAiMode ? (
                  <kbd className="all-saves-search-kbd" aria-hidden="true">
                    /
                  </kbd>
                ) : null}

                {isAiMode ? (
                  <button
                    type="submit"
                    data-slot="button"
                    disabled={aiLoading || !searchInput.trim()}
                    aria-label="Run AI search"
                    title="Ask AI (Enter)"
                    className="all-saves-ai-submit"
                  >
                    <ArrowReturnIcon />
                  </button>
                ) : null}
              </div>
            </form>
          </div>
        </div>
      </header>

      <div ref={stageRef} className="viewer-stage all-saves-stage">
        {isShowingAiPanel ? (
          <section
            className={`all-saves-ai-panel${aiError && !aiError.isLimitReached ? " is-error" : ""}`}
            aria-live="polite"
          >
            <div className="all-saves-ai-panel-head">
              <div className="all-saves-ai-panel-meta">
                <span className="all-saves-ai-badge">
                  <SparkIcon />
                  <span>AI search</span>
                </span>
                {aiLoading ? (
                  <span className="all-saves-ai-scope">
                    Searching{" "}
                    {platform === "all"
                      ? "across your saves"
                      : `your ${platformLabel(platform)} saves`}
                    …
                  </span>
                ) : aiSnapshot ? (
                  <span className="all-saves-ai-scope">
                    {countFormatter.format(aiVisibleMatches.length)}{" "}
                    {aiVisibleMatches.length === 1 ? "match" : "matches"}
                    {" · "}
                    searched{" "}
                    {countFormatter.format(aiSnapshot.result.searchedCount)}
                    {aiSnapshot.result.totalCount >
                    aiSnapshot.result.searchedCount
                      ? ` of ${countFormatter.format(aiSnapshot.result.totalCount)}`
                      : ""}{" "}
                    {aiSnapshot.result.totalCount === 1 ? "save" : "saves"}
                  </span>
                ) : null}
                <AiSearchQuotaPill quota={aiQuota} />
              </div>

              <div className="all-saves-ai-panel-actions">
                {aiSnapshot && aiSnapshot.searchedPlatform !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPlatform("all");
                      runAiSearch(aiSnapshot.result.query, "all");
                    }}
                    className="all-saves-ai-link"
                  >
                    Search all platforms
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleToggleSearchMode("keyword")}
                  className="all-saves-ai-link"
                >
                  Exit AI
                </button>
              </div>
            </div>

            {aiLoading ? (
              <div className="all-saves-ai-loading">
                <Loader
                  variant="dots"
                  size={20}
                  speed={1}
                  label="Running AI search…"
                />
                <span>
                  Reading context for “{aiPendingQuery ?? searchInput.trim()}”…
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
                      onClick={() => runAiSearch(searchInput, platform)}
                    >
                      Try again
                    </Button>
                  ) : null}
                </div>
              )
            ) : aiSnapshot ? (
              <p className="all-saves-ai-answer">{aiSnapshot.result.answer}</p>
            ) : null}
          </section>
        ) : null}

        {!pageData && isFetching && !isShowingAiResults ? (
          <div className="all-saves-empty" role="status" aria-live="polite">
            <Loader
              variant="dots"
              size={30}
              speed={1}
              label="Loading your saves…"
            />
            <p>Loading your library…</p>
          </div>
        ) : error && !isShowingAiResults ? (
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
          isShowingAiResults ? (
            aiSnapshot.result.totalCount === 0 ? (
              <div className="all-saves-empty">
                <h2>
                  {platform === "all"
                    ? "Nothing to search yet"
                    : `No ${platformLabel(platform)} saves yet`}
                </h2>
                <p>
                  {platform === "all"
                    ? "Import your Instagram, YouTube, or Pinterest exports, or connect X first, then ask AI questions across your library."
                    : `Import or sync your ${platformLabel(platform)} saves first, then ask AI questions across them.`}
                </p>
                <div className="all-saves-empty-actions">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      onOpenImport(platform === "all" ? undefined : platform)
                    }
                    className="import-primary-button"
                  >
                    Import &amp; sync
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleToggleSearchMode("keyword")}
                  >
                    Back to all saves
                  </Button>
                </div>
              </div>
            ) : (
              <div className="all-saves-empty">
                <h2>No matching saves found</h2>
                <p>
                  {platform !== "all" &&
                  aiSnapshot.searchedPlatform === "all" &&
                  aiSnapshot.result.counts.total > 0
                    ? `No matches in ${platformLabel(platform)}, but AI found ${countFormatter.format(aiSnapshot.result.counts.total)} across all platforms.`
                    : `Try rephrasing your question or switch back to keyword search.`}
                </p>
                <div className="all-saves-empty-actions">
                  {platform !== "all" &&
                  aiSnapshot.searchedPlatform === "all" &&
                  aiSnapshot.result.counts.total > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleSelectPlatform("all")}
                    >
                      Show all{" "}
                      {countFormatter.format(aiSnapshot.result.counts.total)}{" "}
                      matches
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleToggleSearchMode("keyword")}
                  >
                    Back to all saves
                  </Button>
                </div>
              </div>
            )
          ) : hasActiveFilter ? (
            <div className="all-saves-empty">
              <h2>No matching saves</h2>
              <p>
                {debouncedQuery
                  ? `Nothing matched “${debouncedQuery}”${platform !== "all" ? ` in ${platformLabel(platform)}` : ""}.`
                  : `No saved posts found in ${platformLabel(platform as LibraryPlatform)}.`}
              </p>
              <div className="all-saves-empty-actions">
                {debouncedQuery ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleAskAiWithQuery(debouncedQuery)}
                    className="import-primary-button"
                  >
                    Ask AI instead
                  </Button>
                ) : null}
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
                Import your Instagram, YouTube, or Pinterest exports, or connect
                X, to bring all your saves into one searchable library.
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
            className={`all-saves-grid${(isFetching && !isShowingAiResults) || aiLoading ? " is-refreshing" : ""}`}
            aria-busy={(isFetching && !isShowingAiResults) || aiLoading}
          >
            {activeItems.map((item, index) => {
              const hasTikTokPreview = hasInlineTikTokPreview(item);
              const savedDate = formatSavedDate(item.saved_at);
              const authorLabel =
                item.owner_name ||
                (item.owner_username ? `@${item.owner_username}` : null) ||
                `${platformLabel(item.platform)} post`;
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
                  onClick={() => setPreviewIndex(index)}
                >
                  <div className="all-saves-card-top">
                    <div className="all-saves-card-badges">
                      <span className="all-saves-platform-badge">
                        <PlatformIcon platform={item.platform} />
                        <span>{platformLabel(item.platform)}</span>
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
                        aria-label={`Open original post on ${platformLabel(item.platform)}`}
                        title={`Open on ${platformLabel(item.platform)}`}
                        className="all-saves-card-external"
                      >
                        <ExternalLinkIcon />
                      </a>
                    </div>
                  </div>

                  <AllSavesCardPreview item={item} />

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
                    ) : !hasTikTokPreview ? (
                      <p className="all-saves-card-caption is-empty">
                        No caption stored — open to view post.
                      </p>
                    ) : null}

                    {aiReason ? (
                      <p className="all-saves-card-ai-reason">
                        <span className="all-saves-card-ai-dot" aria-hidden="true" />
                        <span>{aiReason}</span>
                      </p>
                    ) : null}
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
          {aiLoading
            ? "Searching your library with AI…"
            : isShowingAiResults
              ? `Showing ${countFormatter.format(aiVisibleMatches.length)} AI-${aiVisibleMatches.length === 1 ? "matched save" : "matched saves"} for “${aiSnapshot.result.query}”`
              : pageData && pageData.totalItems > 0
                ? `Showing ${countFormatter.format(rangeStart)}–${countFormatter.format(rangeEnd)} of ${countFormatter.format(pageData.totalItems)} ${pageData.totalItems === 1 ? "save" : "saves"}${debouncedQuery ? ` matching “${debouncedQuery}”` : ""}`
                : isFetching
                  ? "Searching your library…"
                  : "No saves to display"}
        </span>

        {!isShowingAiResults && pageData && pageData.totalPages > 1 ? (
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
            {isAiMode ? (
              <>
                <AiSearchQuotaPill quota={aiQuota} />
                {aiQuota && aiQuota.limit > 0 ? " · " : null}
                Press <kbd>Enter</kbd> to ask AI
              </>
            ) : (
              <>
                Press <kbd>/</kbd> to search
              </>
            )}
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
                  onClick={() =>
                    onOpenPlatform(
                      previewItem.platform,
                      previewItem.account_slot === "alt"
                        ? previewItem.platform_account_id
                        : null,
                    )
                  }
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
