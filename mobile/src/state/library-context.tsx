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
  createAltPlatformAccount,
  createCollection as apiCreateCollection,
  deleteCollection as apiDeleteCollection,
  deletePlatformAccount,
  disconnectX as apiDisconnectX,
  getManualImportStatus,
  getXConnectionStatus,
  listCollections as apiListCollections,
  listLibraryItems,
  listPlatformAccounts,
  moveItemToCollection as apiMoveItemToCollection,
  renameCollection as apiRenameCollection,
  renamePlatformAccount,
  startXConnect,
  triggerXSync as apiTriggerXSync,
} from "@/api";
import {
  toSavedPost,
  type AccountSlot,
  type DeletePlatformAccountResult,
  type LibraryCollection,
  type LibraryPlatform,
  type PlatformAccount,
  type PlatformImportSummary,
  type SavedPost,
  type XConnectionStatus,
} from "@/types";
import { useAuth } from "./auth-context";
import {
  PREVIEW_COLLECTIONS,
  PREVIEW_IMPORT_SUMMARIES,
  PREVIEW_PLATFORM_ACCOUNTS,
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

export const EMPTY_X_STATUS: XConnectionStatus = {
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

type CollectionsBySlot = Record<AccountSlot, LibraryCollection[]>;

function feedCacheKey(
  slot: AccountSlot,
  platform: PlatformFilter,
  query: string,
): string {
  return `${slot}::${platform}::${query.trim().toLowerCase()}`;
}

function sortPlatformAccounts(accounts: PlatformAccount[]): PlatformAccount[] {
  return [...accounts].sort((a, b) => {
    if (a.platform !== b.platform) {
      return a.platform.localeCompare(b.platform);
    }
    if (a.slot === b.slot) return 0;
    return a.slot === "main" ? -1 : 1;
  });
}

function buildPreviewCollectionsByAccount(): Record<string, LibraryCollection[]> {
  const map: Record<string, LibraryCollection[]> = {};
  for (const acc of PREVIEW_PLATFORM_ACCOUNTS) {
    map[acc.id] = PREVIEW_COLLECTIONS.filter(
      (col) => col.platform === acc.platform,
    ).map((col) => ({ ...col, platformAccountId: acc.id }));
  }
  return map;
}

function buildPreviewImportSummariesByAccount(): Record<
  string,
  PlatformImportSummary
> {
  const map: Record<string, PlatformImportSummary> = {};
  for (const acc of PREVIEW_PLATFORM_ACCOUNTS) {
    const summary = PREVIEW_IMPORT_SUMMARIES.find(
      (entry) => entry.platform === acc.platform,
    );
    if (summary) {
      map[acc.id] = { ...summary, accountId: acc.id };
    }
  }
  return map;
}

interface LibraryContextValue {
  posts: SavedPost[];
  /** Collections scoped strictly to `activeAccountSlot`. */
  collections: LibraryCollection[];
  collectionsByAccountId: Record<string, LibraryCollection[]>;
  platformAccounts: PlatformAccount[];
  activeAccountSlot: AccountSlot;
  hasAnyAltAccount: boolean;
  /** X connection status for the platform's `Main` account (backward-compatible). */
  xStatus: XConnectionStatus;
  xStatusByAccountId: Record<string, XConnectionStatus>;
  /** Manual import summaries for each platform's `Main` account (backward-compatible). */
  importSummaries: PlatformImportSummary[];
  importSummariesByAccountId: Record<string, PlatformImportSummary>;
  refreshing: boolean;
  feedLoading: boolean;
  feedPlatform: PlatformFilter;
  feedSlot: AccountSlot;
  loadingMore: boolean;
  hasMore: boolean;
  totalItems: number;
  aiSearchEnabled: boolean;
  libraryError: string | null;
  aiResult: AiSearchState | null;
  aiLoading: boolean;
  aiError: string | null;
  aiErrorCode: string | null;
  setActiveAccountSlot: (slot: AccountSlot) => void;
  getAccountsForPlatform: (platform: LibraryPlatform) => PlatformAccount[];
  getAccountBySlot: (
    platform: LibraryPlatform,
    slot: AccountSlot,
  ) => PlatformAccount | undefined;
  ensurePlatformAccounts: (
    platform: LibraryPlatform,
  ) => Promise<PlatformAccount[]>;
  getCollectionsForAccount: (
    platform: LibraryPlatform,
    accountId?: string | null,
  ) => LibraryCollection[];
  getXStatusForAccount: (accountId?: string | null) => XConnectionStatus;
  getImportSummaryForAccount: (
    platform: LibraryPlatform,
    accountId?: string | null,
  ) => PlatformImportSummary | undefined;
  createAltAccount: (
    platform: LibraryPlatform,
    label?: string,
  ) => Promise<PlatformAccount>;
  renameAccount: (
    accountId: string,
    label: string,
  ) => Promise<PlatformAccount>;
  deleteAltAccount: (accountId: string) => Promise<DeletePlatformAccountResult>;
  refreshLibrary: () => Promise<void>;
  queryFeed: (
    platform: PlatformFilter,
    query: string,
    slotOverride?: AccountSlot,
  ) => Promise<void>;
  loadMorePosts: () => Promise<void>;
  registerPosts: (items: SavedPost[]) => void;
  runAiSearch: (query: string, platform?: PlatformFilter) => Promise<void>;
  clearAiSearch: () => void;
  getPostById: (id: string) => SavedPost | undefined;
  getCollectionById: (
    id: string,
    platform?: LibraryPlatform,
    accountId?: string | null,
  ) => LibraryCollection | undefined;
  createManualCollection: (
    platform: LibraryPlatform,
    name: string,
    accountId?: string,
  ) => Promise<LibraryCollection>;
  renameManualCollection: (
    platform: LibraryPlatform,
    collectionId: string,
    name: string,
    accountId?: string,
  ) => Promise<LibraryCollection>;
  deleteManualCollection: (
    platform: LibraryPlatform,
    collectionId: string,
    accountId?: string,
  ) => Promise<void>;
  movePostToCollection: (
    postId: string,
    targetCollectionId: string,
    accountId?: string,
  ) => Promise<void>;
  connectXAccount: (
    accountId?: string,
  ) => Promise<{ connected: boolean; error?: string }>;
  syncXNow: (accountId?: string) => Promise<void>;
  disconnectXAccount: (accountId?: string) => Promise<void>;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [platformAccounts, setPlatformAccounts] = useState<PlatformAccount[]>(
    USE_PREVIEW_DATA ? PREVIEW_PLATFORM_ACCOUNTS : [],
  );
  const [activeAccountSlot, setActiveAccountSlotState] =
    useState<AccountSlot>("main");
  const [posts, setPosts] = useState<SavedPost[]>(
    USE_PREVIEW_DATA ? PREVIEW_POSTS : [],
  );
  const [collectionsBySlot, setCollectionsBySlot] = useState<CollectionsBySlot>(
    USE_PREVIEW_DATA
      ? { main: PREVIEW_COLLECTIONS, alt: [] }
      : { main: [], alt: [] },
  );
  const [collectionsByAccountId, setCollectionsByAccountId] = useState<
    Record<string, LibraryCollection[]>
  >(USE_PREVIEW_DATA ? buildPreviewCollectionsByAccount : {});
  const [xStatus, setXStatus] = useState<XConnectionStatus>(
    USE_PREVIEW_DATA ? PREVIEW_X_STATUS : EMPTY_X_STATUS,
  );
  const [xStatusByAccountId, setXStatusByAccountId] = useState<
    Record<string, XConnectionStatus>
  >(USE_PREVIEW_DATA ? { "acc-x-main": PREVIEW_X_STATUS } : {});
  const [importSummaries, setImportSummaries] = useState<
    PlatformImportSummary[]
  >(USE_PREVIEW_DATA ? PREVIEW_IMPORT_SUMMARIES : []);
  const [importSummariesByAccountId, setImportSummariesByAccountId] = useState<
    Record<string, PlatformImportSummary>
  >(USE_PREVIEW_DATA ? buildPreviewImportSummariesByAccount : {});

  const [refreshing, setRefreshing] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedPlatform, setFeedPlatform] = useState<PlatformFilter>("all");
  const [feedSlot, setFeedSlot] = useState<AccountSlot>("main");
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
  const activeSlotRef = useRef<AccountSlot>("main");
  const platformAccountsRef = useRef<PlatformAccount[]>(platformAccounts);
  platformAccountsRef.current = platformAccounts;

  const feedAbortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  // Shared lookup cache so posts opened from Collection Detail or AI Search
  // always resolve in `/post/[id]` even when not on page 1 of All Saves.
  const postCacheRef = useRef<Map<string, SavedPost>>(new Map());
  // Stale-while-revalidate page-1 cache keyed by `(slot, platform, query)` so
  // switching between `Main`/`Alt` or platform pills never serves cross-account items.
  const feedCacheRef = useRef<Map<string, CachedFeedPage>>(new Map());
  // Synchronous per-post lock preventing duplicate concurrent move requests when a
  // user double-taps before the first move round-trip resolves.
  const movingPostIdsRef = useRef<Set<string>>(new Set());

  const collections = useMemo(
    () => collectionsBySlot[activeAccountSlot] ?? [],
    [collectionsBySlot, activeAccountSlot],
  );

  const hasAnyAltAccount = useMemo(
    () => platformAccounts.some((acc) => acc.slot === "alt"),
    [platformAccounts],
  );

  const getAccountsForPlatform = useCallback(
    (platform: LibraryPlatform): PlatformAccount[] =>
      platformAccounts
        .filter((acc) => acc.platform === platform)
        .sort((a, b) => (a.slot === b.slot ? 0 : a.slot === "main" ? -1 : 1)),
    [platformAccounts],
  );

  const getAccountBySlot = useCallback(
    (platform: LibraryPlatform, slot: AccountSlot): PlatformAccount | undefined =>
      platformAccounts.find(
        (acc) => acc.platform === platform && acc.slot === slot,
      ),
    [platformAccounts],
  );

  const getCollectionsForAccount = useCallback(
    (
      platform: LibraryPlatform,
      accountId?: string | null,
    ): LibraryCollection[] => {
      if (accountId && collectionsByAccountId[accountId]) {
        return collectionsByAccountId[accountId];
      }
      if (!accountId) {
        return collectionsBySlot.main.filter((col) => col.platform === platform);
      }
      return [];
    },
    [collectionsByAccountId, collectionsBySlot.main],
  );

  const getXStatusForAccount = useCallback(
    (accountId?: string | null): XConnectionStatus => {
      if (accountId && xStatusByAccountId[accountId]) {
        return xStatusByAccountId[accountId];
      }
      if (!accountId) return xStatus;
      const acc = platformAccounts.find((entry) => entry.id === accountId);
      if (acc?.slot === "main") return xStatus;
      return {
        ...EMPTY_X_STATUS,
        configured: xStatus.configured,
        accountId,
        accountSlot: acc?.slot ?? null,
        accountLabel: acc?.label ?? null,
      };
    },
    [xStatusByAccountId, xStatus, platformAccounts],
  );

  const getImportSummaryForAccount = useCallback(
    (
      platform: LibraryPlatform,
      accountId?: string | null,
    ): PlatformImportSummary | undefined => {
      if (accountId && importSummariesByAccountId[accountId]) {
        return importSummariesByAccountId[accountId];
      }
      if (!accountId) {
        return importSummaries.find((entry) => entry.platform === platform);
      }
      const acc = platformAccounts.find((entry) => entry.id === accountId);
      if (acc?.slot === "main") {
        return importSummaries.find((entry) => entry.platform === platform);
      }
      return undefined;
    },
    [importSummariesByAccountId, importSummaries, platformAccounts],
  );

  const registerPosts = useCallback((items: SavedPost[]) => {
    for (const item of items) {
      postCacheRef.current.set(item.id, item);
    }
  }, []);

  const clearAiSearch = useCallback(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiResult(null);
    setAiError(null);
    setAiErrorCode(null);
    setAiLoading(false);
  }, []);

  const loadLiveLibrary = useCallback(
    async (slotOverride?: AccountSlot) => {
      if (USE_PREVIEW_DATA || !user) return;
      setRefreshing(true);
      setLibraryError(null);

      const { platform: activePlatform, query: activeQuery } =
        activeFilterRef.current;

      try {
        const accountsRaw = await listPlatformAccounts().catch(
          () => [] as PlatformAccount[],
        );
        const sortedAccounts = sortPlatformAccounts(accountsRaw);
        const anyAlt = sortedAccounts.some((acc) => acc.slot === "alt");

        let effectiveSlot = slotOverride ?? activeSlotRef.current;
        if (effectiveSlot === "alt" && !anyAlt) {
          effectiveSlot = "main";
          activeSlotRef.current = "main";
          setActiveAccountSlotState("main");
        }

        const xAccounts = sortedAccounts.filter((acc) => acc.platform === "x");
        const xMainAccount = xAccounts.find((acc) => acc.slot === "main");

        // Build collection fetch targets covering every platform's Main account
        // plus every existing Alt account so Main and Alt stay strictly isolated.
        type CollectionFetchTarget = {
          platform: LibraryPlatform;
          slot: AccountSlot;
          accountId?: string;
        };
        const collectionTargets: CollectionFetchTarget[] = [];
        for (const platform of ACTIVE_PLATFORMS) {
          const pAccounts = sortedAccounts.filter(
            (acc) => acc.platform === platform,
          );
          const mainAcc = pAccounts.find((acc) => acc.slot === "main");
          const altAcc = pAccounts.find((acc) => acc.slot === "alt");
          collectionTargets.push({
            platform,
            slot: "main",
            accountId: mainAcc?.id,
          });
          if (altAcc) {
            collectionTargets.push({
              platform,
              slot: "alt",
              accountId: altAcc.id,
            });
          }
        }

        // Build manual import status targets for every archive platform's Main + Alt accounts.
        type ImportFetchTarget = {
          platform: LibraryPlatform;
          slot: AccountSlot;
          accountId?: string;
        };
        const importTargets: ImportFetchTarget[] = [];
        for (const platform of MANUAL_IMPORT_PLATFORMS) {
          const pAccounts = sortedAccounts.filter(
            (acc) => acc.platform === platform,
          );
          const mainAcc = pAccounts.find((acc) => acc.slot === "main");
          const altAcc = pAccounts.find((acc) => acc.slot === "alt");
          importTargets.push({
            platform,
            slot: "main",
            accountId: mainAcc?.id,
          });
          if (altAcc) {
            importTargets.push({
              platform,
              slot: "alt",
              accountId: altAcc.id,
            });
          }
        }

        const [
          firstPage,
          xStatusEntries,
          manualStatusEntries,
          collectionEntries,
        ] = await Promise.all([
          listLibraryItems({
            platform: activePlatform,
            query: activeQuery,
            page: 1,
            perPage: PAGE_SIZE,
            accountSlot: effectiveSlot,
          }),
          xAccounts.length > 0
            ? Promise.all(
                xAccounts.map(async (acc) => ({
                  account: acc,
                  status: await getXConnectionStatus(acc.id).catch(() => ({
                    ...EMPTY_X_STATUS,
                    accountId: acc.id,
                    accountSlot: acc.slot,
                    accountLabel: acc.label,
                  })),
                })),
              )
            : getXConnectionStatus()
                .catch(() => EMPTY_X_STATUS)
                .then((status) => [{ account: null, status }]),
          Promise.all(
            importTargets.map(async (target) => ({
              target,
              status: await getManualImportStatus(
                target.platform,
                target.accountId,
              ).catch(() => null),
            })),
          ),
          Promise.all(
            collectionTargets.map(async (target) => {
              const cols = await apiListCollections(
                target.platform,
                target.accountId,
              ).catch(() => [] as LibraryCollection[]);
              const annotated = cols.map((col) => ({
                ...col,
                platformAccountId:
                  col.platformAccountId ?? target.accountId ?? null,
              }));
              return { target, collections: annotated };
            }),
          ),
        ]);

        const nextCollectionsBySlot: CollectionsBySlot = { main: [], alt: [] };
        const nextCollectionsByAccountId: Record<string, LibraryCollection[]> =
          {};

        for (const entry of collectionEntries) {
          nextCollectionsBySlot[entry.target.slot].push(...entry.collections);
          if (entry.target.accountId) {
            nextCollectionsByAccountId[entry.target.accountId] =
              entry.collections;
          }
        }

        const nextXStatusByAccountId: Record<string, XConnectionStatus> = {};
        let resolvedMainXStatus: XConnectionStatus = EMPTY_X_STATUS;
        for (const entry of xStatusEntries) {
          const resolvedId = entry.account?.id ?? entry.status.accountId ?? null;
          if (resolvedId) {
            nextXStatusByAccountId[resolvedId] = entry.status;
          }
          if (
            !entry.account ||
            entry.account.slot === "main" ||
            (xMainAccount && resolvedId === xMainAccount.id)
          ) {
            resolvedMainXStatus = entry.status;
          }
        }

        const nextImportSummariesByAccountId: Record<
          string,
          PlatformImportSummary
        > = {};
        const mainManualByPlatform = new Map<
          LibraryPlatform,
          NonNullable<(typeof manualStatusEntries)[number]["status"]>
        >();

        for (const entry of manualStatusEntries) {
          if (entry.target.slot === "main" && entry.status) {
            mainManualByPlatform.set(entry.target.platform, entry.status);
          }
          if (entry.target.accountId) {
            const cols = nextCollectionsByAccountId[entry.target.accountId] ?? [];
            const acc = sortedAccounts.find(
              (a) => a.id === entry.target.accountId,
            );
            nextImportSummariesByAccountId[entry.target.accountId] = {
              platform: entry.target.platform,
              accountId: entry.target.accountId,
              totalItems: entry.status?.totalSavedItems ?? acc?.itemCount ?? 0,
              collectionCount: cols.length,
              lastImportedAt: entry.status?.lastImportedAt ?? null,
            };
          }
        }

        // Also populate X entries in `importSummariesByAccountId` for uniform lookup.
        for (const acc of xAccounts) {
          const xSt = nextXStatusByAccountId[acc.id];
          const cols = nextCollectionsByAccountId[acc.id] ?? [];
          nextImportSummariesByAccountId[acc.id] = {
            platform: "x",
            accountId: acc.id,
            totalItems: xSt?.totalSavedItems ?? acc.itemCount,
            collectionCount: cols.length,
            lastImportedAt: xSt?.lastSyncedAt ?? null,
          };
        }

        const nextMainSummaries: PlatformImportSummary[] = ACTIVE_PLATFORMS.map(
          (platform) => {
            const mainAcc = sortedAccounts.find(
              (a) => a.platform === platform && a.slot === "main",
            );
            const manual = mainManualByPlatform.get(platform);
            const mainCols = nextCollectionsBySlot.main.filter(
              (col) => col.platform === platform,
            );
            return {
              platform,
              accountId: mainAcc?.id ?? null,
              totalItems:
                platform === "x"
                  ? resolvedMainXStatus.totalSavedItems ||
                    mainAcc?.itemCount ||
                    0
                  : (manual?.totalSavedItems ??
                    mainAcc?.itemCount ??
                    (effectiveSlot === "main"
                      ? firstPage.counts[platform]
                      : 0) ??
                    0),
              collectionCount: mainCols.length,
              lastImportedAt:
                platform === "x"
                  ? resolvedMainXStatus.lastSyncedAt
                  : (manual?.lastImportedAt ?? null),
            };
          },
        );

        const mappedPosts = firstPage.items.map(toSavedPost);
        registerPosts(mappedPosts);
        feedCacheRef.current.clear();
        feedCacheRef.current.set(
          feedCacheKey(effectiveSlot, activePlatform, activeQuery),
          {
            items: mappedPosts,
            page: firstPage.page,
            hasMore: firstPage.hasMore,
            totalItems: firstPage.totalItems,
            aiSearchEnabled: firstPage.aiSearchEnabled,
          },
        );

        setPlatformAccounts(sortedAccounts);
        setPosts(mappedPosts);
        setFeedPlatform(activePlatform);
        setFeedSlot(effectiveSlot);
        setPage(firstPage.page);
        setHasMore(firstPage.hasMore);
        setTotalItems(firstPage.totalItems);
        setAiSearchEnabled(firstPage.aiSearchEnabled);
        setCollectionsBySlot(nextCollectionsBySlot);
        setCollectionsByAccountId(nextCollectionsByAccountId);
        setXStatus(resolvedMainXStatus);
        setXStatusByAccountId(nextXStatusByAccountId);
        setImportSummaries(nextMainSummaries);
        setImportSummariesByAccountId(nextImportSummariesByAccountId);
      } catch (caught) {
        setLibraryError(
          caught instanceof Error
            ? caught.message
            : "Could not load your saved library.",
        );
      } finally {
        setRefreshing(false);
      }
    },
    [user, registerPosts],
  );

  useEffect(() => {
    if (USE_PREVIEW_DATA) return;
    if (!user) {
      feedAbortRef.current?.abort();
      aiAbortRef.current?.abort();
      postCacheRef.current.clear();
      feedCacheRef.current.clear();
      activeSlotRef.current = "main";
      setActiveAccountSlotState("main");
      setPlatformAccounts([]);
      setPosts([]);
      setFeedPlatform("all");
      setFeedSlot("main");
      setCollectionsBySlot({ main: [], alt: [] });
      setCollectionsByAccountId({});
      setXStatus(EMPTY_X_STATUS);
      setXStatusByAccountId({});
      setImportSummaries([]);
      setImportSummariesByAccountId({});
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

  // Poll any X account (Main or Alt) while an initial or manual bookmark sync is running.
  const anyXSyncInProgress = useMemo(
    () =>
      xStatus.syncInProgress ||
      Object.values(xStatusByAccountId).some((entry) => entry.syncInProgress),
    [xStatus.syncInProgress, xStatusByAccountId],
  );

  useEffect(() => {
    if (USE_PREVIEW_DATA || !user || !anyXSyncInProgress) return;
    const timer = setInterval(() => {
      const syncingIds = Object.entries(xStatusByAccountId)
        .filter(([, entry]) => entry.syncInProgress)
        .map(([accountId]) => accountId);

      const pollTargets: Array<string | undefined> =
        syncingIds.length > 0 ? syncingIds : [undefined];

      Promise.all(
        pollTargets.map(async (accountId) => ({
          accountId,
          next: await getXConnectionStatus(accountId),
        })),
      )
        .then((results) => {
          let finishedAny = false;
          for (const { accountId, next } of results) {
            if (!next.syncInProgress) {
              finishedAny = true;
            }
            const resolvedId = accountId ?? next.accountId ?? null;
            if (resolvedId) {
              setXStatusByAccountId((prev) => ({
                ...prev,
                [resolvedId]: next,
              }));
            }
            if (!accountId || next.accountSlot === "main") {
              setXStatus(next);
            }
          }
          if (finishedAny) {
            loadLiveLibrary().catch(() => {});
          }
        })
        .catch(() => {});
    }, X_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [user, anyXSyncInProgress, xStatusByAccountId, loadLiveLibrary]);

  const queryFeed = useCallback(
    async (
      platform: PlatformFilter,
      query: string,
      slotOverride?: AccountSlot,
    ) => {
      const slot = slotOverride ?? activeSlotRef.current;
      activeFilterRef.current = { platform, query };
      if (USE_PREVIEW_DATA || !user) {
        setFeedPlatform(platform);
        setFeedSlot(slot);
        return;
      }

      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;

      const cacheKey = feedCacheKey(slot, platform, query);
      const cached = feedCacheRef.current.get(cacheKey);
      if (cached) {
        // Hydrate immediately from slot-partitioned cache, then revalidate silently.
        setPosts(cached.items);
        setFeedPlatform(platform);
        setFeedSlot(slot);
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
          accountSlot: slot,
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
        setFeedSlot(slot);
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

  const setActiveAccountSlot = useCallback(
    (slot: AccountSlot) => {
      if (slot === activeSlotRef.current) return;
      activeSlotRef.current = slot;
      setActiveAccountSlotState(slot);
      clearAiSearch();
      const { platform, query } = activeFilterRef.current;
      queryFeed(platform, query, slot).catch(() => {});
    },
    [clearAiSearch, queryFeed],
  );

  const ensurePlatformAccounts = useCallback(
    async (platform: LibraryPlatform): Promise<PlatformAccount[]> => {
      if (USE_PREVIEW_DATA) {
        return platformAccountsRef.current.filter(
          (acc) => acc.platform === platform,
        );
      }
      const fetched = await listPlatformAccounts(platform);
      setPlatformAccounts((prev) =>
        sortPlatformAccounts([
          ...prev.filter((acc) => acc.platform !== platform),
          ...fetched,
        ]),
      );
      return fetched;
    },
    [],
  );

  const createAltAccount = useCallback(
    async (
      platform: LibraryPlatform,
      label?: string,
    ): Promise<PlatformAccount> => {
      if (USE_PREVIEW_DATA) {
        const created: PlatformAccount = {
          id: `acc-${platform}-alt-${Date.now()}`,
          platform,
          slot: "alt",
          label: label?.trim() || "Alt",
          itemCount: 0,
          collectionCount: 0,
          createdAt: new Date().toISOString(),
        };
        setPlatformAccounts((prev) =>
          sortPlatformAccounts([...prev, created]),
        );
        setCollectionsByAccountId((prev) => ({ ...prev, [created.id]: [] }));
        return created;
      }

      const created = await createAltPlatformAccount(platform, label);
      await loadLiveLibrary();
      return created;
    },
    [loadLiveLibrary],
  );

  const renameAccount = useCallback(
    async (accountId: string, label: string): Promise<PlatformAccount> => {
      const trimmed = label.trim();
      if (USE_PREVIEW_DATA) {
        let updated: PlatformAccount | null = null;
        setPlatformAccounts((prev) =>
          prev.map((acc) => {
            if (acc.id !== accountId) return acc;
            updated = { ...acc, label: trimmed };
            return updated;
          }),
        );
        if (!updated) {
          throw new Error("Account not found.");
        }
        return updated;
      }

      const updated = await renamePlatformAccount(accountId, trimmed);
      setPlatformAccounts((prev) =>
        sortPlatformAccounts(
          prev.map((acc) => (acc.id === accountId ? updated : acc)),
        ),
      );
      loadLiveLibrary().catch(() => {});
      return updated;
    },
    [loadLiveLibrary],
  );

  const deleteAltAccount = useCallback(
    async (accountId: string): Promise<DeletePlatformAccountResult> => {
      if (USE_PREVIEW_DATA) {
        const target = platformAccountsRef.current.find(
          (acc) => acc.id === accountId,
        );
        const remaining = platformAccountsRef.current.filter(
          (acc) => acc.id !== accountId,
        );
        setPlatformAccounts(remaining);
        setCollectionsByAccountId((prev) => {
          const next = { ...prev };
          delete next[accountId];
          return next;
        });
        if (!remaining.some((acc) => acc.slot === "alt")) {
          activeSlotRef.current = "main";
          setActiveAccountSlotState("main");
        }
        return {
          deletedAccountId: accountId,
          platform: target?.platform ?? "instagram",
          deletedItems: target?.itemCount ?? 0,
          deletedCollections: target?.collectionCount ?? 0,
        };
      }

      const result = await deletePlatformAccount(accountId);
      feedCacheRef.current.clear();
      const remainingAlts = platformAccountsRef.current.filter(
        (acc) => acc.slot === "alt" && acc.id !== accountId,
      );
      const nextSlot: AccountSlot =
        activeSlotRef.current === "alt" && remainingAlts.length === 0
          ? "main"
          : activeSlotRef.current;
      if (nextSlot !== activeSlotRef.current) {
        activeSlotRef.current = nextSlot;
        setActiveAccountSlotState(nextSlot);
        clearAiSearch();
      }
      await loadLiveLibrary(nextSlot);
      return result;
    },
    [clearAiSearch, loadLiveLibrary],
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
    const slot = activeSlotRef.current;
    try {
      const nextPage = await listLibraryItems({
        platform,
        query,
        page: page + 1,
        perPage: PAGE_SIZE,
        accountSlot: slot,
      });
      if (activeSlotRef.current !== slot) return;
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

  const runAiSearch = useCallback(
    async (rawQuery: string, platform?: PlatformFilter) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        clearAiSearch();
        return;
      }

      const slot = activeSlotRef.current;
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
              if ((post.accountSlot ?? "main") !== slot) {
                return false;
              }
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

        const response = await aiSearchItems(trimmed, platform, {
          accountSlot: slot,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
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
    (id: string, platform?: LibraryPlatform, accountId?: string | null) => {
      if (accountId && collectionsByAccountId[accountId]) {
        const hit = collectionsByAccountId[accountId].find(
          (col) => col.id === id && (!platform || col.platform === platform),
        );
        if (hit) return hit;
      }
      const inActiveSlot = collections.find(
        (col) => col.id === id && (!platform || col.platform === platform),
      );
      if (inActiveSlot) return inActiveSlot;
      const otherSlot: AccountSlot =
        activeAccountSlot === "main" ? "alt" : "main";
      return collectionsBySlot[otherSlot].find(
        (col) => col.id === id && (!platform || col.platform === platform),
      );
    },
    [collectionsByAccountId, collections, collectionsBySlot, activeAccountSlot],
  );

  const resolveAccountSlotForId = useCallback(
    (accountId?: string | null): AccountSlot => {
      if (!accountId) return activeSlotRef.current;
      const found = platformAccountsRef.current.find(
        (acc) => acc.id === accountId,
      );
      return found?.slot ?? activeSlotRef.current;
    },
    [],
  );

  const createManualCollection = useCallback(
    async (
      platform: LibraryPlatform,
      name: string,
      accountId?: string,
    ): Promise<LibraryCollection> => {
      const trimmed = name.trim();
      const effectiveAccountId =
        accountId ??
        platformAccountsRef.current.find(
          (acc) =>
            acc.platform === platform && acc.slot === activeSlotRef.current,
        )?.id;
      const targetSlot = resolveAccountSlotForId(effectiveAccountId);

      if (!USE_PREVIEW_DATA) {
        const raw = await apiCreateCollection(
          platform,
          trimmed,
          effectiveAccountId,
        );
        const created: LibraryCollection = {
          ...raw,
          platformAccountId:
            raw.platformAccountId ?? effectiveAccountId ?? null,
        };
        setCollectionsBySlot((prev) => ({
          ...prev,
          [targetSlot]: [created, ...prev[targetSlot]],
        }));
        if (created.platformAccountId) {
          const accKey = created.platformAccountId;
          setCollectionsByAccountId((prev) => ({
            ...prev,
            [accKey]: [created, ...(prev[accKey] ?? [])],
          }));
        }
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
        platformAccountId: effectiveAccountId ?? null,
      };
      setCollectionsBySlot((prev) => ({
        ...prev,
        [targetSlot]: [created, ...prev[targetSlot]],
      }));
      if (effectiveAccountId) {
        setCollectionsByAccountId((prev) => ({
          ...prev,
          [effectiveAccountId]: [created, ...(prev[effectiveAccountId] ?? [])],
        }));
      }
      return created;
    },
    [resolveAccountSlotForId],
  );

  const renameManualCollection = useCallback(
    async (
      platform: LibraryPlatform,
      collectionId: string,
      name: string,
      accountId?: string,
    ): Promise<LibraryCollection> => {
      const trimmed = name.trim();
      const effectiveAccountId =
        accountId ??
        platformAccountsRef.current.find(
          (acc) =>
            acc.platform === platform && acc.slot === activeSlotRef.current,
        )?.id;

      const patchList = (
        list: LibraryCollection[],
        replacement: LibraryCollection,
      ) =>
        list.map((col) =>
          col.platform === platform &&
          col.id === collectionId &&
          (!effectiveAccountId ||
            !col.platformAccountId ||
            col.platformAccountId === effectiveAccountId)
            ? replacement
            : col,
        );

      if (!USE_PREVIEW_DATA) {
        const raw = await apiRenameCollection(
          platform,
          collectionId,
          trimmed,
          effectiveAccountId,
        );
        const updated: LibraryCollection = {
          ...raw,
          platformAccountId:
            raw.platformAccountId ?? effectiveAccountId ?? null,
        };
        setCollectionsBySlot((prev) => ({
          main: patchList(prev.main, updated),
          alt: patchList(prev.alt, updated),
        }));
        if (updated.platformAccountId) {
          const accKey = updated.platformAccountId;
          setCollectionsByAccountId((prev) => ({
            ...prev,
            [accKey]: patchList(prev[accKey] ?? [], updated),
          }));
        }
        return updated;
      }

      let renamed: LibraryCollection | null = null;
      const updatePreview = (list: LibraryCollection[]) =>
        list.map((col) => {
          if (
            col.platform !== platform ||
            col.id !== collectionId ||
            (effectiveAccountId &&
              col.platformAccountId &&
              col.platformAccountId !== effectiveAccountId)
          ) {
            return col;
          }
          renamed = { ...col, name: trimmed };
          return renamed;
        });

      setCollectionsBySlot((prev) => ({
        main: updatePreview(prev.main),
        alt: updatePreview(prev.alt),
      }));
      if (effectiveAccountId) {
        setCollectionsByAccountId((prev) => ({
          ...prev,
          [effectiveAccountId]: updatePreview(prev[effectiveAccountId] ?? []),
        }));
      }
      if (!renamed) {
        throw new Error("Collection not found.");
      }
      return renamed;
    },
    [],
  );

  const deleteManualCollection = useCallback(
    async (
      platform: LibraryPlatform,
      collectionId: string,
      accountId?: string,
    ) => {
      const effectiveAccountId =
        accountId ??
        platformAccountsRef.current.find(
          (acc) =>
            acc.platform === platform && acc.slot === activeSlotRef.current,
        )?.id;

      if (!USE_PREVIEW_DATA) {
        await apiDeleteCollection(platform, collectionId, effectiveAccountId);
        await loadLiveLibrary();
        return;
      }

      const dropFromList = (list: LibraryCollection[]) =>
        list.filter(
          (col) =>
            !(
              col.platform === platform &&
              col.id === collectionId &&
              (!effectiveAccountId ||
                !col.platformAccountId ||
                col.platformAccountId === effectiveAccountId)
            ),
        );

      setCollectionsBySlot((prev) => ({
        main: dropFromList(prev.main),
        alt: dropFromList(prev.alt),
      }));
      if (effectiveAccountId) {
        setCollectionsByAccountId((prev) => ({
          ...prev,
          [effectiveAccountId]: dropFromList(prev[effectiveAccountId] ?? []),
        }));
      }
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
    async (postId: string, targetCollectionId: string, accountId?: string) => {
      if (movingPostIdsRef.current.has(postId)) return;
      if (targetCollectionId === OTHER_COLLECTION_ID) return;

      const existing = getPostById(postId);
      if (!existing) return;
      if (existing.collectionIds.includes(targetCollectionId)) return;

      const effectiveAccountId =
        accountId ?? existing.platformAccountId ?? undefined;
      const fromCollectionId =
        existing.collectionIds[0] ?? OTHER_COLLECTION_ID;
      const targetSlot = resolveAccountSlotForId(effectiveAccountId);

      movingPostIdsRef.current.add(postId);
      try {
        if (!USE_PREVIEW_DATA) {
          await apiMoveItemToCollection(
            existing.platform,
            postId,
            targetCollectionId,
            fromCollectionId,
            effectiveAccountId,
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
          apiListCollections(existing.platform, effectiveAccountId)
            .then((fresh) => {
              const annotated = fresh.map((col) => ({
                ...col,
                platformAccountId:
                  col.platformAccountId ?? effectiveAccountId ?? null,
              }));
              setCollectionsBySlot((prev) => ({
                ...prev,
                [targetSlot]: [
                  ...prev[targetSlot].filter(
                    (col) => col.platform !== existing.platform,
                  ),
                  ...annotated,
                ],
              }));
              if (effectiveAccountId) {
                setCollectionsByAccountId((prev) => ({
                  ...prev,
                  [effectiveAccountId]: annotated,
                }));
              }
            })
            .catch(() => {});
          return;
        }

        setCollectionsBySlot((prev) => ({
          ...prev,
          [targetSlot]: prev[targetSlot].map((col) => {
            if (col.platform !== existing.platform) return col;
            const nextCount = posts.filter((p) => {
              if (p.platform !== col.platform) return false;
              if (p.id === postId) return col.id === targetCollectionId;
              return p.collectionIds.includes(col.id);
            }).length;
            return { ...col, itemCount: nextCount };
          }),
        }));
      } finally {
        movingPostIdsRef.current.delete(postId);
      }
    },
    [getPostById, posts, resolveAccountSlotForId],
  );

  const connectXAccount = useCallback(
    async (accountId?: string) => {
      if (USE_PREVIEW_DATA) {
        const updateStatus = (current: XConnectionStatus): XConnectionStatus => ({
          ...current,
          connected: true,
          xUsername:
            current.xUsername ?? (accountId ? "chima_alt" : "chima_dev"),
          lastSyncedAt: new Date().toISOString(),
        });
        if (accountId) {
          setXStatusByAccountId((prev) => ({
            ...prev,
            [accountId]: updateStatus(prev[accountId] ?? EMPTY_X_STATUS),
          }));
        }
        const acc = platformAccountsRef.current.find((a) => a.id === accountId);
        if (!accountId || acc?.slot === "main") {
          setXStatus(updateStatus);
        }
        return { connected: true };
      }

      const { authorizeUrl } = await startXConnect(accountId);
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
    },
    [loadLiveLibrary],
  );

  const syncXNow = useCallback(
    async (accountId?: string) => {
      const acc = accountId
        ? platformAccountsRef.current.find((a) => a.id === accountId)
        : undefined;
      const isMain = !accountId || acc?.slot === "main";

      if (accountId) {
        setXStatusByAccountId((prev) => ({
          ...prev,
          [accountId]: {
            ...(prev[accountId] ?? EMPTY_X_STATUS),
            syncInProgress: true,
          },
        }));
      }
      if (isMain) {
        setXStatus((current) => ({ ...current, syncInProgress: true }));
      }

      try {
        if (USE_PREVIEW_DATA) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          const now = new Date().toISOString();
          if (accountId) {
            setXStatusByAccountId((prev) => ({
              ...prev,
              [accountId]: {
                ...(prev[accountId] ?? EMPTY_X_STATUS),
                connected: true,
                syncInProgress: false,
                lastSyncedAt: now,
              },
            }));
          }
          if (isMain) {
            setXStatus((current) => ({
              ...current,
              connected: true,
              syncInProgress: false,
              lastSyncedAt: now,
            }));
          }
        } else {
          await apiTriggerXSync(accountId);
          await loadLiveLibrary();
        }
      } catch (error) {
        if (accountId) {
          setXStatusByAccountId((prev) => ({
            ...prev,
            [accountId]: {
              ...(prev[accountId] ?? EMPTY_X_STATUS),
              syncInProgress: false,
            },
          }));
        }
        if (isMain) {
          setXStatus((current) => ({ ...current, syncInProgress: false }));
        }
        throw error;
      }
    },
    [loadLiveLibrary],
  );

  const disconnectXAccount = useCallback(
    async (accountId?: string) => {
      if (!USE_PREVIEW_DATA) {
        await apiDisconnectX(accountId);
      }
      const acc = accountId
        ? platformAccountsRef.current.find((a) => a.id === accountId)
        : undefined;
      const isMain = !accountId || acc?.slot === "main";

      const clearStatus = (current: XConnectionStatus): XConnectionStatus => ({
        ...current,
        connected: false,
        xUsername: null,
        status: null,
      });

      if (accountId) {
        setXStatusByAccountId((prev) => ({
          ...prev,
          [accountId]: clearStatus(prev[accountId] ?? EMPTY_X_STATUS),
        }));
      }
      if (isMain) {
        setXStatus(clearStatus);
      }
    },
    [],
  );

  const value = useMemo<LibraryContextValue>(
    () => ({
      posts,
      collections,
      collectionsByAccountId,
      platformAccounts,
      activeAccountSlot,
      hasAnyAltAccount,
      xStatus,
      xStatusByAccountId,
      importSummaries,
      importSummariesByAccountId,
      refreshing,
      feedLoading,
      feedPlatform,
      feedSlot,
      loadingMore,
      hasMore,
      totalItems,
      aiSearchEnabled,
      libraryError,
      aiResult,
      aiLoading,
      aiError,
      aiErrorCode,
      setActiveAccountSlot,
      getAccountsForPlatform,
      getAccountBySlot,
      ensurePlatformAccounts,
      getCollectionsForAccount,
      getXStatusForAccount,
      getImportSummaryForAccount,
      createAltAccount,
      renameAccount,
      deleteAltAccount,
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
      collectionsByAccountId,
      platformAccounts,
      activeAccountSlot,
      hasAnyAltAccount,
      xStatus,
      xStatusByAccountId,
      importSummaries,
      importSummariesByAccountId,
      refreshing,
      feedLoading,
      feedPlatform,
      feedSlot,
      loadingMore,
      hasMore,
      totalItems,
      aiSearchEnabled,
      libraryError,
      aiResult,
      aiLoading,
      aiError,
      aiErrorCode,
      setActiveAccountSlot,
      getAccountsForPlatform,
      getAccountBySlot,
      ensurePlatformAccounts,
      getCollectionsForAccount,
      getXStatusForAccount,
      getImportSummaryForAccount,
      createAltAccount,
      renameAccount,
      deleteAltAccount,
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
