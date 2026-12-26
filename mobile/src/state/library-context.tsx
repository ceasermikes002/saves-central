import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as WebBrowser from "expo-web-browser";
import {
  OTHER_COLLECTION_ID,
  getBillingErrorInfo,
  type PlatformFilter,
} from "@saves-central/core";
import {
  MOBILE_X_REDIRECT_URI,
  USE_PREVIEW_DATA,
  aiSearchItems,
  createCollection as apiCreateCollection,
  deleteCollection as apiDeleteCollection,
  disconnectX as apiDisconnectX,
  getManualImportStatus,
  getXConnectionStatus,
  listCollections as apiListCollections,
  listLibraryItems,
  moveItemToCollection as apiMoveItemToCollection,
  renameCollection as apiRenameCollection,
  startXConnect,
  triggerXSync as apiTriggerXSync,
} from "@/api";
import {
  toSavedPost,
  type LibraryCollection,
  type LibraryPlatform,
  type PlatformImportSummary,
  type SavedPost,
  type XConnectionStatus,
} from "@/types";
import { useAuth } from "./auth-context";
import {
  PREVIEW_COLLECTIONS,
  PREVIEW_IMPORT_SUMMARIES,
  PREVIEW_POSTS,
  PREVIEW_X_STATUS,
} from "./preview-data";

const ACTIVE_PLATFORMS: readonly LibraryPlatform[] = [
  "instagram",
  "x",
  "youtube",
  "pinterest",
  "tiktok",
];

const MANUAL_IMPORT_PLATFORMS: readonly LibraryPlatform[] = [
  "instagram",
  "youtube",
  "pinterest",
  "tiktok",
];

const PAGE_SIZE = 30;
const X_POLL_INTERVAL_MS = 3500;

const EMPTY_X_STATUS: XConnectionStatus = {
  configured: false,
  connected: false,
  status: null,
  xUserId: null,
  xUsername: null,
  xDisplayName: null,
  syncInProgress: false,
  lastSyncedAt: null,
  lastManualSyncAt: null,
  nextManualSyncAt: null,
  nextScheduledSyncAt: null,
  canManualSync: false,
  lastSyncError: null,
  lastBatchId: null,
  totalSavedItems: 0,
  autoSyncIntervalDays: 14,
  manualSyncCooldownHours: 24,
};

export interface AiSearchMatchItem {
  post: SavedPost;
  reason: string;
}

export interface AiSearchState {
  query: string;
  answer: string;
  matches: AiSearchMatchItem[];
  model: string;
}

interface CachedFeedPage {
  items: SavedPost[];
  page: number;
  hasMore: boolean;
  totalItems: number;
  aiSearchEnabled: boolean;
}

function feedCacheKey(platform: PlatformFilter, query: string): string {
  return `${platform}::${query.trim().toLowerCase()}`;
}

interface LibraryContextValue {
  posts: SavedPost[];
  collections: LibraryCollection[];
  xStatus: XConnectionStatus;
  importSummaries: PlatformImportSummary[];
  refreshing: boolean;
  feedLoading: boolean;
  feedPlatform: PlatformFilter;
  loadingMore: boolean;
  hasMore: boolean;
  totalItems: number;
  aiSearchEnabled: boolean;
  libraryError: string | null;
  aiResult: AiSearchState | null;
  aiLoading: boolean;
  aiError: string | null;
  aiErrorCode: string | null;
  refreshLibrary: () => Promise<void>;
  queryFeed: (platform: PlatformFilter, query: string) => Promise<void>;
  loadMorePosts: () => Promise<void>;
  registerPosts: (items: SavedPost[]) => void;
  runAiSearch: (query: string, platform?: PlatformFilter) => Promise<void>;
  clearAiSearch: () => void;
  getPostById: (id: string) => SavedPost | undefined;
  getCollectionById: (
    id: string,
    platform?: LibraryPlatform,
  ) => LibraryCollection | undefined;
  createManualCollection: (
    platform: LibraryPlatform,
    name: string,
  ) => Promise<LibraryCollection>;
  renameManualCollection: (
    platform: LibraryPlatform,
    collectionId: string,
    name: string,
  ) => Promise<LibraryCollection>;
  deleteManualCollection: (
    platform: LibraryPlatform,
    collectionId: string,
  ) => Promise<void>;
  movePostToCollection: (
    postId: string,
    targetCollectionId: string,
  ) => Promise<void>;
  connectXAccount: () => Promise<{ connected: boolean; error?: string }>;
  syncXNow: () => Promise<void>;
  disconnectXAccount: () => Promise<void>;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [posts, setPosts] = useState<SavedPost[]>(
    USE_PREVIEW_DATA ? PREVIEW_POSTS : [],
  );
  const [collections, setCollections] = useState<LibraryCollection[]>(
    USE_PREVIEW_DATA ? PREVIEW_COLLECTIONS : [],
  );
  const [xStatus, setXStatus] = useState<XConnectionStatus>(
    USE_PREVIEW_DATA ? PREVIEW_X_STATUS : EMPTY_X_STATUS,
  );
  const [importSummaries, setImportSummaries] = useState<
    PlatformImportSummary[]
  >(USE_PREVIEW_DATA ? PREVIEW_IMPORT_SUMMARIES : []);
  const [refreshing, setRefreshing] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedPlatform, setFeedPlatform] = useState<PlatformFilter>("all");
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalItems, setTotalItems] = useState(
    USE_PREVIEW_DATA ? PREVIEW_POSTS.length : 0,
  );
  const [aiSearchEnabled, setAiSearchEnabled] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const [aiResult, setAiResult] = useState<AiSearchState | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiErrorCode, setAiErrorCode] = useState<string | null>(null);

  const activeFilterRef = useRef<{ platform: PlatformFilter; query: string }>({
    platform: "all",
    query: "",
  });
  const feedAbortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  // Shared lookup cache so posts opened from Collection Detail or AI Search
  // always resolve in `/post/[id]` even when not on page 1 of All Saves.
  const postCacheRef = useRef<Map<string, SavedPost>>(new Map());
  // Stale-while-revalidate page-1 cache keyed by `(platform, query)` so switching
  // back to a previously viewed platform pill renders immediately with zero lag.
  const feedCacheRef = useRef<Map<string, CachedFeedPage>>(new Map());
  // Synchronous per-post lock preventing duplicate concurrent move requests when a
  // user double-taps before the first move round-trip resolves.
  const movingPostIdsRef = useRef<Set<string>>(new Set());

  const registerPosts = useCallback((items: SavedPost[]) => {
    for (const item of items) {
      postCacheRef.current.set(item.id, item);
    }
  }, []);

  const loadLiveLibrary = useCallback(async () => {
    if (USE_PREVIEW_DATA || !user) return;
    setRefreshing(true);
    setLibraryError(null);
    const { platform: activePlatform, query: activeQuery } =
      activeFilterRef.current;

    try {
      const [firstPage, status, manualStatuses, collectionBatches] =
        await Promise.all([
          listLibraryItems({
            platform: activePlatform,
            query: activeQuery,
            page: 1,
            perPage: PAGE_SIZE,
          }),
          getXConnectionStatus().catch(() => EMPTY_X_STATUS),
          Promise.all(
            MANUAL_IMPORT_PLATFORMS.map((platform) =>
              getManualImportStatus(platform).catch(() => null),
            ),
          ),
          Promise.all(
            ACTIVE_PLATFORMS.map((platform) =>
              apiListCollections(platform).catch(
                () => [] as LibraryCollection[],
              ),
            ),
          ),
        ]);

      const mergedCollections = collectionBatches.flat();
      const mappedPosts = firstPage.items.map(toSavedPost);
      registerPosts(mappedPosts);
      feedCacheRef.current.clear();
      feedCacheRef.current.set(feedCacheKey(activePlatform, activeQuery), {
        items: mappedPosts,
        page: firstPage.page,
        hasMore: firstPage.hasMore,
        totalItems: firstPage.totalItems,
        aiSearchEnabled: firstPage.aiSearchEnabled,
      });

      const statusByPlatform = new Map(
        manualStatuses
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .map((entry) => [entry.platform, entry]),
      );

      setPosts(mappedPosts);
      setFeedPlatform(activePlatform);
      setPage(firstPage.page);
      setHasMore(firstPage.hasMore);
      setTotalItems(firstPage.totalItems);
      setAiSearchEnabled(firstPage.aiSearchEnabled);
      setCollections(mergedCollections);
      setXStatus(status);
      setImportSummaries(
        ACTIVE_PLATFORMS.map((platform) => {
          const manual = statusByPlatform.get(platform);
          return {
            platform,
            totalItems:
              manual?.totalSavedItems ?? firstPage.counts[platform] ?? 0,
            collectionCount: mergedCollections.filter(
              (col) => col.platform === platform,
            ).length,
            lastImportedAt:
              platform === "x"
                ? status.lastSyncedAt
                : (manual?.lastImportedAt ?? null),
          };
        }),
      );
    } catch (caught) {
      setLibraryError(
        caught instanceof Error
          ? caught.message
          : "Could not load your saved library.",
      );
    } finally {
      setRefreshing(false);
    }
  }, [user, registerPosts]);

  useEffect(() => {
    if (USE_PREVIEW_DATA) return;
    if (!user) {
      feedAbortRef.current?.abort();
      aiAbortRef.current?.abort();
      postCacheRef.current.clear();
      feedCacheRef.current.clear();
      setPosts([]);
      setFeedPlatform("all");
      setCollections([]);
      setXStatus(EMPTY_X_STATUS);
      setImportSummaries([]);
      setHasMore(false);
      setTotalItems(0);
      setAiResult(null);
      setAiError(null);
      setAiErrorCode(null);
      setLibraryError(null);
      return;
    }
    loadLiveLibrary().catch(() => {});
  }, [user, loadLiveLibrary]);

  // Poll X connection status while an initial or manual bookmark sync is running on the backend.
  useEffect(() => {
    if (USE_PREVIEW_DATA || !user || !xStatus.syncInProgress) return;
    const timer = setInterval(() => {
      getXConnectionStatus()
        .then((next) => {
          setXStatus(next);
          if (!next.syncInProgress) {
            loadLiveLibrary().catch(() => {});
          }
        })
        .catch(() => {});
    }, X_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [user, xStatus.syncInProgress, loadLiveLibrary]);

  const queryFeed = useCallback(
    async (platform: PlatformFilter, query: string) => {
      activeFilterRef.current = { platform, query };
      if (USE_PREVIEW_DATA || !user) return;

      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;

      const cacheKey = feedCacheKey(platform, query);
      const cached = feedCacheRef.current.get(cacheKey);
      if (cached) {
        // Hydrate immediately from cache on repeat pill switches, then revalidate silently.
        setPosts(cached.items);
        setFeedPlatform(platform);
        setPage(cached.page);
        setHasMore(cached.hasMore);
        setTotalItems(cached.totalItems);
        setAiSearchEnabled(cached.aiSearchEnabled);
        setFeedLoading(false);
        setLibraryError(null);
      } else {
        setFeedLoading(true);
        setLibraryError(null);
      }

      try {
        const result = await listLibraryItems({
          platform,
          query,
          page: 1,
          perPage: PAGE_SIZE,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const mapped = result.items.map(toSavedPost);
        registerPosts(mapped);
        feedCacheRef.current.set(cacheKey, {
          items: mapped,
          page: result.page,
          hasMore: result.hasMore,
          totalItems: result.totalItems,
          aiSearchEnabled: result.aiSearchEnabled,
        });
        setPosts(mapped);
        setFeedPlatform(platform);
        setPage(result.page);
        setHasMore(result.hasMore);
        setTotalItems(result.totalItems);
        setAiSearchEnabled(result.aiSearchEnabled);
      } catch (caught) {
        if (controller.signal.aborted) return;
        if (!cached) {
          setLibraryError(
            caught instanceof Error
              ? caught.message
              : "Could not filter your saved library.",
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setFeedLoading(false);
        }
      }
    },
    [user, registerPosts],
  );

  const refreshLibrary = useCallback(async () => {
    if (USE_PREVIEW_DATA) {
      setRefreshing(true);
      try {
        await new Promise((resolve) => setTimeout(resolve, 400));
      } finally {
        setRefreshing(false);
      }
      return;
    }
    await loadLiveLibrary();
  }, [loadLiveLibrary]);

  const loadMorePosts = useCallback(async () => {
    if (
      USE_PREVIEW_DATA ||
      !user ||
      !hasMore ||
      loadingMore ||
      refreshing ||
      feedLoading
    ) {
      return;
    }
    setLoadingMore(true);
    const { platform, query } = activeFilterRef.current;
    try {
      const nextPage = await listLibraryItems({
        platform,
        query,
        page: page + 1,
        perPage: PAGE_SIZE,
      });
      const incoming = nextPage.items.map(toSavedPost);
      registerPosts(incoming);
      setPosts((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const deduped = incoming.filter((item) => !seen.has(item.id));
        return [...prev, ...deduped];
      });
      setPage(nextPage.page);
      setHasMore(nextPage.hasMore);
      setTotalItems(nextPage.totalItems);
    } catch {
      // Preserve loaded items on transient pagination error.
    } finally {
      setLoadingMore(false);
    }
  }, [user, hasMore, loadingMore, refreshing, feedLoading, page, registerPosts]);

  const clearAiSearch = useCallback(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiResult(null);
    setAiError(null);
    setAiErrorCode(null);
    setAiLoading(false);
  }, []);

  const runAiSearch = useCallback(
    async (rawQuery: string, platform?: PlatformFilter) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        clearAiSearch();
        return;
      }

      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setAiLoading(true);
      setAiError(null);
      setAiErrorCode(null);
      try {
        if (USE_PREVIEW_DATA) {
          await new Promise((resolve) => setTimeout(resolve, 450));
          const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
          const matched = posts
            .filter((post) => {
              if (platform && platform !== "all" && post.platform !== platform) {
                return false;
              }
              const haystack = [
                post.title,
                post.caption,
                post.ownerName,
                post.ownerUsername,
                post.boardName,
                ...post.hashtags,
              ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
              return terms.some((term) => haystack.includes(term));
            })
            .map((post) => ({
              post,
              reason: `Matches your query "${trimmed}" based on caption and tags.`,
            }));

          setAiResult({
            query: trimmed,
            answer:
              matched.length > 0
                ? `Found ${matched.length} relevant ${
                    matched.length === 1 ? "save" : "saves"
                  } in preview mode.`
                : `No preview saves matched "${trimmed}".`,
            matches: matched,
            model: "preview",
          });
          return;
        }

        const response = await aiSearchItems(
          trimmed,
          platform,
          controller.signal,
        );
        const mappedMatches: AiSearchMatchItem[] = response.matches.map(
          (entry) => ({
            post: toSavedPost(entry.item),
            reason: entry.reason,
          }),
        );
        registerPosts(mappedMatches.map((m) => m.post));
        setAiResult({
          query: response.query || trimmed,
          answer: response.answer,
          matches: mappedMatches,
          model: response.model,
        });
      } catch (caught) {
        if (controller.signal.aborted) return;
        const billingErr = getBillingErrorInfo(caught);
        setAiErrorCode(billingErr?.code ?? null);
        setAiError(
          caught instanceof Error ? caught.message : "AI search failed.",
        );
      } finally {
        if (!controller.signal.aborted) {
          setAiLoading(false);
        }
      }
    },
    [clearAiSearch, posts, registerPosts],
  );

  const getPostById = useCallback(
    (id: string) =>
      posts.find((post) => post.id === id) ??
      aiResult?.matches.find((match) => match.post.id === id)?.post ??
      postCacheRef.current.get(id),
    [posts, aiResult],
  );

  const getCollectionById = useCallback(
    (id: string, platform?: LibraryPlatform) =>
      collections.find(
        (col) => col.id === id && (!platform || col.platform === platform),
      ),
    [collections],
  );

  const createManualCollection = useCallback(
    async (
      platform: LibraryPlatform,
      name: string,
    ): Promise<LibraryCollection> => {
      const trimmed = name.trim();
      if (!USE_PREVIEW_DATA) {
        const created = await apiCreateCollection(platform, trimmed);
        setCollections((prev) => [created, ...prev]);
        return created;
      }

      const created: LibraryCollection = {
        id: `col-${platform}-${Date.now()}`,
        platform,
        name: trimmed,
        source: "manual",
        itemCount: 0,
        importedItemCount: 0,
        manualItemCount: 0,
      };
      setCollections((prev) => [created, ...prev]);
      return created;
    },
    [],
  );

  const renameManualCollection = useCallback(
    async (
      platform: LibraryPlatform,
      collectionId: string,
      name: string,
    ): Promise<LibraryCollection> => {
      const trimmed = name.trim();
      if (!USE_PREVIEW_DATA) {
        const updated = await apiRenameCollection(
          platform,
          collectionId,
          trimmed,
        );
        setCollections((prev) =>
          prev.map((col) =>
            col.platform === platform && col.id === collectionId
              ? updated
              : col,
          ),
        );
        return updated;
      }

      let renamed: LibraryCollection | null = null;
      setCollections((prev) =>
        prev.map((col) => {
          if (col.platform !== platform || col.id !== collectionId) return col;
          renamed = { ...col, name: trimmed };
          return renamed;
        }),
      );
      if (!renamed) {
        throw new Error("Collection not found.");
      }
      return renamed;
    },
    [],
  );

  const deleteManualCollection = useCallback(
    async (platform: LibraryPlatform, collectionId: string) => {
      if (!USE_PREVIEW_DATA) {
        await apiDeleteCollection(platform, collectionId);
        await loadLiveLibrary();
        return;
      }

      setCollections((prev) =>
        prev.filter(
          (col) => !(col.platform === platform && col.id === collectionId),
        ),
      );
      setPosts((prev) =>
        prev.map((post) =>
          post.platform !== platform
            ? post
            : {
                ...post,
                collectionIds: post.collectionIds.filter(
                  (id) => id !== collectionId,
                ),
              },
        ),
      );
    },
    [loadLiveLibrary],
  );

  const movePostToCollection = useCallback(
    async (postId: string, targetCollectionId: string) => {
      if (movingPostIdsRef.current.has(postId)) return;
      if (targetCollectionId === OTHER_COLLECTION_ID) return;

      const existing = getPostById(postId);
      if (!existing) return;
      if (existing.collectionIds.includes(targetCollectionId)) return;

      const fromCollectionId =
        existing.collectionIds[0] ?? OTHER_COLLECTION_ID;

      movingPostIdsRef.current.add(postId);
      try {
        if (!USE_PREVIEW_DATA) {
          await apiMoveItemToCollection(
            existing.platform,
            postId,
            targetCollectionId,
            fromCollectionId,
          );
        }

        const updatedPost: SavedPost = {
          ...existing,
          collectionIds: [targetCollectionId],
          membershipSource: "manual",
        };
        postCacheRef.current.set(postId, updatedPost);
        feedCacheRef.current.clear();

        setPosts((prevPosts) =>
          prevPosts.map((post) => (post.id === postId ? updatedPost : post)),
        );

        if (!USE_PREVIEW_DATA) {
          apiListCollections(existing.platform)
            .then((fresh) => {
              setCollections((prev) => [
                ...prev.filter((col) => col.platform !== existing.platform),
                ...fresh,
              ]);
            })
            .catch(() => {});
          return;
        }

        setCollections((prevCols) => {
          const target = prevCols.find(
            (c) =>
              c.platform === existing.platform && c.id === targetCollectionId,
          );
          if (!target) return prevCols;
          return prevCols.map((col) => {
            if (col.platform !== target.platform) return col;
            const nextCount = posts.filter((p) => {
              if (p.platform !== col.platform) return false;
              if (p.id === postId) return col.id === targetCollectionId;
              return p.collectionIds.includes(col.id);
            }).length;
            return { ...col, itemCount: nextCount };
          });
        });
      } finally {
        movingPostIdsRef.current.delete(postId);
      }
    },
    [getPostById, posts],
  );

  const connectXAccount = useCallback(async () => {
    if (USE_PREVIEW_DATA) {
      setXStatus((current) => ({
        ...current,
        connected: true,
        xUsername: current.xUsername ?? "chima_dev",
        lastSyncedAt: new Date().toISOString(),
      }));
      return { connected: true };
    }

    const { authorizeUrl } = await startXConnect();
    const authResult = await WebBrowser.openAuthSessionAsync(
      authorizeUrl,
      MOBILE_X_REDIRECT_URI,
    );

    if (authResult.type !== "success" || !authResult.url) {
      return { connected: false };
    }

    try {
      const parsed = new URL(authResult.url);
      const xError = parsed.searchParams.get("x_error");
      if (xError) {
        return { connected: false, error: xError };
      }
      const connected = parsed.searchParams.get("x_connected") === "1";
      if (connected) {
        await loadLiveLibrary();
      }
      return { connected };
    } catch {
      await loadLiveLibrary();
      return { connected: true };
    }
  }, [loadLiveLibrary]);

  const syncXNow = useCallback(async () => {
    setXStatus((current) => ({ ...current, syncInProgress: true }));
    try {
      if (USE_PREVIEW_DATA) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        setXStatus((current) => ({
          ...current,
          connected: true,
          syncInProgress: false,
          lastSyncedAt: new Date().toISOString(),
        }));
      } else {
        await apiTriggerXSync();
        await loadLiveLibrary();
      }
    } catch (error) {
      setXStatus((current) => ({ ...current, syncInProgress: false }));
      throw error;
    }
  }, [loadLiveLibrary]);

  const disconnectXAccount = useCallback(async () => {
    if (!USE_PREVIEW_DATA) {
      await apiDisconnectX();
    }
    setXStatus((current) => ({
      ...current,
      connected: false,
      xUsername: null,
      status: null,
    }));
  }, []);

  const value = useMemo<LibraryContextValue>(
    () => ({
      posts,
      collections,
      xStatus,
      importSummaries,
      refreshing,
      feedLoading,
      feedPlatform,
      loadingMore,
      hasMore,
      totalItems,
      aiSearchEnabled,
      libraryError,
      aiResult,
      aiLoading,
      aiError,
      aiErrorCode,
      refreshLibrary,
      queryFeed,
      loadMorePosts,
      registerPosts,
      runAiSearch,
      clearAiSearch,
      getPostById,
      getCollectionById,
      createManualCollection,
      renameManualCollection,
      deleteManualCollection,
      movePostToCollection,
      connectXAccount,
      syncXNow,
      disconnectXAccount,
    }),
    [
      posts,
      collections,
      xStatus,
      importSummaries,
      refreshing,
      feedLoading,
      feedPlatform,
      loadingMore,
      hasMore,
      totalItems,
      aiSearchEnabled,
      libraryError,
      aiResult,
      aiLoading,
      aiError,
      aiErrorCode,
      refreshLibrary,
      queryFeed,
      loadMorePosts,
      registerPosts,
      runAiSearch,
      clearAiSearch,
      getPostById,
      getCollectionById,
      createManualCollection,
      renameManualCollection,
      deleteManualCollection,
      movePostToCollection,
      connectXAccount,
      syncXNow,
      disconnectXAccount,
    ],
  );

  return (
    <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) {
    throw new Error("useLibrary must be used inside <LibraryProvider>");
  }
  return ctx;
}
