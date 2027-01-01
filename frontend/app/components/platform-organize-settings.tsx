"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { useSharedBillingStatus } from "../hooks/use-billing-status";
import {
  syncAccountIdInUrl,
  usePlatformAccounts,
} from "../hooks/use-platform-accounts";
import { CollectionSelect } from "./collection-select";
import { ManualImportFreshness } from "./manual-import-freshness";
import {
  AltReadOnlyBanner,
  PlatformAccountSwitcher,
} from "./platform-account-switcher";
import {
  OTHER_COLLECTION_ID,
  createManualCollection,
  deleteManualCollection,
  moveUnassignedItems,
  reassignManualItem,
  renameManualCollection,
  undoManualItemMove,
} from "../lib/collections-api";
import { instagramLibraryApi } from "../lib/platforms/instagram-api";
import { pinterestLibraryApi } from "../lib/platforms/pinterest-api";
import { tiktokLibraryApi } from "../lib/platforms/tiktok-api";
import { xLibraryApi } from "../lib/platforms/x-api";
import { youtubeLibraryApi } from "../lib/platforms/youtube-api";
import { ApiRequestError } from "../lib/saved-library-api";
import type {
  LibraryCollection,
  LibraryItemBase,
  LibraryPage,
  MembershipSource,
  PlatformLibraryApi,
} from "../lib/saved-library-types";

const ORGANIZE_PAGE_SIZE = 20;
const MAX_COLLECTION_NAME_LENGTH = 80;

type OrganizePlatform = "instagram" | "x" | "youtube" | "pinterest" | "tiktok";

interface OrganizablePost extends LibraryItemBase {
  id: string;
  url: string;
  canonical_url?: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  owner_name: string | null;
  owner_username: string | null;
  saved_at: string | null;
}

interface FeedbackNotice {
  message: string;
  undo?: { collectionId: string; itemId: string };
}

interface ActionErrorState {
  message: string;
  isCollectionLimit?: boolean;
}

function toActionError(caught: unknown, fallback: string): ActionErrorState {
  const isCollectionLimit =
    caught instanceof ApiRequestError &&
    (caught.code === "manual_collection_limit_reached" ||
      caught.status === 402);
  return {
    message: toErrorMessage(caught, fallback),
    isCollectionLimit,
  };
}

function getPlatformApi(
  platform: OrganizePlatform,
): PlatformLibraryApi<OrganizablePost> {
  switch (platform) {
    case "instagram":
      return instagramLibraryApi;
    case "youtube":
      return youtubeLibraryApi;
    case "pinterest":
      return pinterestLibraryApi;
    case "tiktok":
      return tiktokLibraryApi;
    case "x":
      return xLibraryApi;
  }
}

function toErrorMessage(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message.trim()
    ? caught.message
    : fallback;
}

function formatSavedDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    parsed,
  );
}

function formatCollectionOrigin(source: LibraryCollection["source"]): string {
  switch (source) {
    case "manual":
      return "Custom";
    case "virtual":
      return "Not in a collection";
    default:
      return "Export";
  }
}

interface PlatformOrganizeSettingsProps {
  platform: OrganizePlatform;
}

/**
 * Full collection & saved-post organizing workbench under `/settings/instagram` and `/settings/x`.
 *
 * Supports creating, renaming, and deleting manual collections; searching and filtering mixed
 * imported/manual branches; single and bulk moving of unassigned `"Other"` posts; and reassigning
 * or undoing manually-added posts.
 */
export function PlatformOrganizeSettings({
  platform,
}: PlatformOrganizeSettingsProps) {
  const searchParams = useSearchParams();
  const initialAccountId =
    searchParams.get("account_id") ?? searchParams.get("accountId");

  const billing = useSharedBillingStatus();
  const accountsState = usePlatformAccounts({
    platform,
    initialAccountId,
  });
  const activeAccountId = accountsState.queryAccountId;
  const mutationAccountId = accountsState.selectedAccount?.id ?? activeAccountId;
  const isAltSelected = accountsState.selectedAccount?.slot === "alt";
  const isAltReadOnly =
    isAltSelected && billing.loaded && !billing.multiAccountEnabled;

  const api = useMemo(() => getPlatformApi(platform), [platform]);
  const platformLabel =
    platform === "instagram"
      ? "Instagram"
      : platform === "youtube"
        ? "YouTube"
        : platform === "pinterest"
          ? "Pinterest"
          : platform === "tiktok"
            ? "TikTok"
            : "X";
  const itemNoun =
    platform === "instagram"
      ? "post"
      : platform === "youtube" || platform === "tiktok"
        ? "video"
        : platform === "pinterest"
          ? "pin"
          : "bookmark";
  const itemPlural =
    platform === "instagram"
      ? "posts"
      : platform === "youtube" || platform === "tiktok"
        ? "videos"
        : platform === "pinterest"
          ? "pins"
          : "bookmarks";

  const [collections, setCollections] = useState<LibraryCollection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<
    string | null
  >(null);
  const [sourceFilter, setSourceFilter] = useState<MembershipSource | null>(
    null,
  );
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);

  const [pageData, setPageData] = useState<LibraryPage<OrganizablePost> | null>(
    null,
  );
  const [loadingCollections, setLoadingCollections] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mutating, setMutating] = useState(false);
  const mutatingRef = useRef(false);
  const [notice, setNotice] = useState<FeedbackNotice | null>(null);
  const [actionError, setActionError] = useState<ActionErrorState | null>(null);

  // Left-pane collection creation & inline management state
  const [createOpen, setCreateOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [manageMode, setManageMode] = useState<"idle" | "rename" | "delete">(
    "idle",
  );
  const [managedId, setManagedId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Right-pane bulk selection & destination state
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [targetCollectionId, setTargetCollectionId] = useState<string>("");
  const [inlineCreateTarget, setInlineCreateTarget] = useState(false);
  const [inlineTargetName, setInlineTargetName] = useState("");
  const [rowTargets, setRowTargets] = useState<Record<string, string>>({});

  const collectionReqRef = useRef(0);
  const itemsReqRef = useRef(0);

  // Debounce live search queries so typing does not fire a request on every keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadCollections = useCallback(
    async (options?: { silent?: boolean; preferredId?: string | null }) => {
      const reqId = ++collectionReqRef.current;
      if (!options?.silent) {
        itemsReqRef.current += 1;
        setLoadingCollections(true);
        setLoadingItems(false);
        setLoadError(null);
        setCollections([]);
        setSelectedCollectionId(null);
        setPageData(null);
        setSelectedItemIds([]);
      }
      try {
        const result = await api.listCollections(undefined, activeAccountId);
        if (reqId !== collectionReqRef.current) return null;
        setCollections(result);
        setSelectedCollectionId((current) => {
          const preferred = options?.preferredId;
          if (preferred && result.some((c) => c.id === preferred)) {
            return preferred;
          }
          if (current && result.some((c) => c.id === current)) {
            return current;
          }
          // Default to "Other" when unassigned posts exist so users land directly on triage.
          const other = result.find((c) => c.id === OTHER_COLLECTION_ID);
          return other?.id ?? result[0]?.id ?? null;
        });
        return result;
      } catch (caught) {
        if (reqId !== collectionReqRef.current) return null;
        if (!options?.silent) {
          setCollections([]);
          setSelectedCollectionId(null);
          setPageData(null);
          setLoadError(toErrorMessage(caught, "Could not load collections."));
        }
        return null;
      } finally {
        if (!options?.silent && reqId === collectionReqRef.current) {
          setLoadingCollections(false);
        }
      }
    },
    [activeAccountId, api],
  );

  const loadItems = useCallback(
    async (
      collectionId: string,
      pageNum: number,
      options?: {
        source?: MembershipSource | null;
        query?: string;
        silent?: boolean;
      },
    ) => {
      const reqId = ++itemsReqRef.current;
      if (!options?.silent) {
        setLoadingItems(true);
        setLoadError(null);
      }
      try {
        const result = await api.listItems(
          collectionId,
          pageNum,
          ORGANIZE_PAGE_SIZE,
          undefined,
          {
            accountId: activeAccountId,
            source: options?.source ?? null,
            query: options?.query ?? "",
          },
        );
        if (reqId !== itemsReqRef.current) return null;
        setPageData(result);
        setSelectedItemIds([]);
        return result;
      } catch (caught) {
        if (reqId !== itemsReqRef.current) return null;
        setPageData(null);
        setLoadError(
          toErrorMessage(caught, `Could not load ${platformLabel} ${itemPlural}.`),
        );
        return null;
      } finally {
        if (!options?.silent && reqId === itemsReqRef.current) {
          setLoadingItems(false);
        }
      }
    },
    [activeAccountId, api, itemPlural, platformLabel],
  );

  useEffect(() => {
    // Starts initial asynchronous fetch of the platform's collections.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCollections();
    return () => {
      collectionReqRef.current += 1;
      itemsReqRef.current += 1;
    };
  }, [loadCollections]);

  useEffect(() => {
    if (!selectedCollectionId) return;
    // Starts asynchronous fetch for the active collection, page, branch, and search query.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadItems(selectedCollectionId, page, {
      source: sourceFilter,
      query: debouncedQuery,
    });
  }, [selectedCollectionId, page, sourceFilter, debouncedQuery, loadItems]);

  const activePageData = selectedCollectionId ? pageData : null;

  const selectedCollection =
    collections.find((c) => c.id === selectedCollectionId) ?? null;
  const isOther = selectedCollection?.id === OTHER_COLLECTION_ID;
  const isManualCollection = selectedCollection?.source === "manual";
  const hasMixedBranches = Boolean(
    selectedCollection &&
      selectedCollection.source !== "virtual" &&
      selectedCollection.importedItemCount > 0 &&
      selectedCollection.manualItemCount > 0,
  );
  const activeManageMode =
    selectedCollection && managedId === selectedCollection.id
      ? manageMode
      : "idle";

  // Sort "Other" first in the organizer list so unassigned triage stays prominent.
  const orderedCollections = useMemo(() => {
    const other = collections.filter((c) => c.id === OTHER_COLLECTION_ID);
    const rest = collections.filter((c) => c.id !== OTHER_COLLECTION_ID);
    return [...other, ...rest];
  }, [collections]);

  const destinationCollections = useMemo(
    () =>
      collections.filter(
        (c) => c.id !== OTHER_COLLECTION_ID && c.id !== selectedCollectionId,
      ),
    [collections, selectedCollectionId],
  );

  // Require an explicit bulk destination pick instead of silently defaulting to the first
  // collection, so a single click never moves posts to an unintended target.
  const effectiveTargetId = destinationCollections.some(
    (c) => c.id === targetCollectionId,
  )
    ? targetCollectionId
    : "";
  const effectiveTargetName =
    destinationCollections.find((c) => c.id === effectiveTargetId)?.name ??
    null;

  const countFormatter = new Intl.NumberFormat();
  const visibleItems = activePageData?.items ?? [];
  const allOnPageSelected =
    visibleItems.length > 0 &&
    visibleItems.every((item) => selectedItemIds.includes(item.id));

  const handleSelectAccount = (accountId: string) => {
    const target = accountsState.accounts.find((a) => a.id === accountId);
    accountsState.selectAccount(accountId);
    syncAccountIdInUrl(target?.slot === "alt" ? accountId : null);
    setSourceFilter(null);
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
    setSelectedItemIds([]);
    setCreateOpen(false);
    setManageMode("idle");
    setManagedId(null);
    setInlineCreateTarget(false);
    setInlineTargetName("");
    setRowTargets({});
    setNotice(null);
    setActionError(null);
  };

  const handleSelectCollection = (id: string) => {
    setSelectedCollectionId(id);
    setSourceFilter(null);
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
    setSelectedItemIds([]);
    setManageMode("idle");
    setManagedId(null);
    setActionError(null);
  };

  const refreshAfterMutation = async (
    collectionId: string,
    updatedCollections: LibraryCollection[] | null,
    fallbackId: string | null,
  ): Promise<boolean> => {
    const stillExists = updatedCollections?.find((c) => c.id === collectionId);
    if (!stillExists) {
      setSourceFilter(null);
      setPage(1);
      if (fallbackId && updatedCollections?.some((c) => c.id === fallbackId)) {
        setSelectedCollectionId(fallbackId);
      }
      return false;
    }

    const branchEmptied =
      (sourceFilter === "manual" && stillExists.manualItemCount === 0) ||
      (sourceFilter === "import" && stillExists.importedItemCount === 0);
    if (branchEmptied) {
      setSourceFilter(null);
      setPage(1);
      return true;
    }

    const nextPageData = await loadItems(collectionId, page, {
      source: sourceFilter,
      query: debouncedQuery,
      silent: true,
    });
    if (nextPageData && nextPageData.items.length === 0 && page > 1) {
      setPage(Math.max(1, Math.min(page - 1, nextPageData.totalPages || 1)));
    }
    return true;
  };

  const handleCreateCollection = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = newCollectionName.trim();
    if (!trimmed || mutating || isAltReadOnly) return;

    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await createManualCollection(
        platform,
        trimmed,
        mutationAccountId,
      );
      await loadCollections({ silent: true, preferredId: created.id });
      setSelectedCollectionId(created.id);
      setSourceFilter(null);
      setPage(1);
      setNewCollectionName("");
      setCreateOpen(false);
      setNotice({ message: `Created "${created.name}".` });
      void accountsState.refresh();
    } catch (caught) {
      setActionError(toActionError(caught, "Could not create collection."));
    } finally {
      setMutating(false);
    }
  };

  const handleRenameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedCollection || mutating || isAltReadOnly) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    if (trimmed === selectedCollection.name) {
      setManageMode("idle");
      setManagedId(null);
      return;
    }

    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await renameManualCollection(
        platform,
        selectedCollection.id,
        trimmed,
        mutationAccountId,
      );
      await loadCollections({ silent: true, preferredId: updated.id });
      setManageMode("idle");
      setManagedId(null);
      setNotice({ message: `Renamed to "${updated.name}".` });
    } catch (caught) {
      setActionError(toActionError(caught, "Could not rename collection."));
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedCollection || mutating) return;
    const deletedName = selectedCollection.name;
    const deletedId = selectedCollection.id;

    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await deleteManualCollection(
        platform,
        deletedId,
        mutationAccountId,
      );
      const preferred =
        result.returnedToOtherCount > 0 ? OTHER_COLLECTION_ID : null;
      await loadCollections({ silent: true, preferredId: preferred });
      setManageMode("idle");
      setManagedId(null);
      setSourceFilter(null);
      setPage(1);
      const returnedText =
        result.returnedToOtherCount > 0
          ? ` ${countFormatter.format(result.returnedToOtherCount)} ${result.returnedToOtherCount === 1 ? itemNoun : itemPlural} returned to Other.`
          : "";
      setNotice({ message: `Deleted "${deletedName}".${returnedText}` });
      void accountsState.refresh();
    } catch (caught) {
      setActionError(toActionError(caught, "Could not delete collection."));
    } finally {
      setMutating(false);
    }
  };

  const handleMoveUnassigned = async (
    itemIds: string[],
    destinationId: string,
  ) => {
    if (
      itemIds.length === 0 ||
      !destinationId ||
      mutatingRef.current ||
      mutating ||
      isAltReadOnly
    )
      return;
    const destName =
      collections.find((c) => c.id === destinationId)?.name ?? "collection";

    mutatingRef.current = true;
    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await moveUnassignedItems(
        platform,
        destinationId,
        itemIds,
        mutationAccountId,
      );
      setRowTargets((current) => {
        const next = { ...current };
        for (const movedId of itemIds) {
          delete next[movedId];
        }
        return next;
      });
      const updated = await loadCollections({
        silent: true,
        preferredId: OTHER_COLLECTION_ID,
      });
      const stayedInOther = await refreshAfterMutation(
        OTHER_COLLECTION_ID,
        updated,
        destinationId,
      );
      const movedLabel =
        result.movedCount === 1
          ? `Moved 1 ${itemNoun} to "${destName}".`
          : `Moved ${countFormatter.format(result.movedCount)} ${itemPlural} to "${destName}".`;
      setNotice({
        message: stayedInOther ? movedLabel : `${movedLabel} Other is now empty.`,
        undo:
          result.movedItemIds.length === 1
            ? { collectionId: destinationId, itemId: result.movedItemIds[0] }
            : undefined,
      });
    } catch (caught) {
      setActionError(toActionError(caught, `Could not move ${itemPlural}.`));
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const handleCreateTargetAndMove = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = inlineTargetName.trim();
    if (!trimmed || mutatingRef.current || mutating || isAltReadOnly) return;
    const idsToMove =
      selectedItemIds.length > 0
        ? selectedItemIds
        : visibleItems[0]
          ? [visibleItems[0].id]
          : [];
    if (idsToMove.length === 0) return;

    mutatingRef.current = true;
    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await createManualCollection(
        platform,
        trimmed,
        mutationAccountId,
      );
      const result = await moveUnassignedItems(
        platform,
        created.id,
        idsToMove,
        mutationAccountId,
      );
      setTargetCollectionId(created.id);
      setInlineTargetName("");
      setInlineCreateTarget(false);
      const updated = await loadCollections({
        silent: true,
        preferredId: OTHER_COLLECTION_ID,
      });
      const stayedInOther = await refreshAfterMutation(
        OTHER_COLLECTION_ID,
        updated,
        created.id,
      );
      const countCopy =
        result.movedCount === 1
          ? `1 ${itemNoun}`
          : `${countFormatter.format(result.movedCount)} ${itemPlural}`;
      setNotice({
        message: stayedInOther
          ? `Created "${created.name}" and moved ${countCopy} there.`
          : `Created "${created.name}" and moved ${countCopy} there. Other is now empty.`,
        undo:
          result.movedItemIds.length === 1
            ? { collectionId: created.id, itemId: result.movedItemIds[0] }
            : undefined,
      });
      void accountsState.refresh();
    } catch (caught) {
      setActionError(
        toActionError(caught, "Could not create collection and move items."),
      );
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const handleReassignItem = async (itemId: string, toCollectionId: string) => {
    if (
      !selectedCollectionId ||
      !toCollectionId ||
      mutatingRef.current ||
      mutating ||
      isAltReadOnly
    ) {
      return;
    }
    const destName =
      collections.find((c) => c.id === toCollectionId)?.name ?? "collection";

    mutatingRef.current = true;
    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      await reassignManualItem(
        platform,
        itemId,
        selectedCollectionId,
        toCollectionId,
        mutationAccountId,
      );
      setRowTargets((current) => {
        const next = { ...current };
        delete next[itemId];
        return next;
      });
      const updated = await loadCollections({
        silent: true,
        preferredId: selectedCollectionId,
      });
      await refreshAfterMutation(selectedCollectionId, updated, toCollectionId);
      setNotice({ message: `Moved ${itemNoun} to "${destName}".` });
    } catch (caught) {
      setActionError(toActionError(caught, `Could not move ${itemNoun}.`));
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const handleUndoMove = async (collectionId: string, itemId: string) => {
    if (mutatingRef.current || mutating || isAltReadOnly) return;

    mutatingRef.current = true;
    setMutating(true);
    setActionError(null);
    setNotice(null);
    try {
      await undoManualItemMove(
        platform,
        collectionId,
        itemId,
        mutationAccountId,
      );
      const viewingSource = selectedCollectionId === collectionId;
      const preferred = viewingSource ? collectionId : OTHER_COLLECTION_ID;
      const updated = await loadCollections({
        silent: true,
        preferredId: preferred,
      });
      if (viewingSource) {
        await refreshAfterMutation(collectionId, updated, OTHER_COLLECTION_ID);
      } else if (selectedCollectionId === OTHER_COLLECTION_ID) {
        await loadItems(OTHER_COLLECTION_ID, page, {
          query: debouncedQuery,
          silent: true,
        });
      }
      setNotice({ message: `Returned ${itemNoun} to Other.` });
    } catch (caught) {
      setActionError(
        toActionError(caught, `Could not return ${itemNoun} to Other.`),
      );
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const toggleItemSelection = (id: string) => {
    setSelectedItemIds((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );
  };

  const toggleSelectAllOnPage = () => {
    if (allOnPageSelected) {
      setSelectedItemIds([]);
    } else {
      setSelectedItemIds(visibleItems.map((item) => item.id));
    }
  };

  const importHref =
    isAltSelected && accountsState.selectedAccount
      ? `/library?view=import&platform=${platform}&account_id=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : `/library?view=import&platform=${platform}`;

  const accountHeader = (
    <>
      <PlatformAccountSwitcher
        platform={platform}
        accounts={accountsState.accounts}
        selectedAccount={accountsState.selectedAccount}
        loading={accountsState.loading}
        mutating={accountsState.mutating}
        multiAccountEnabled={billing.multiAccountEnabled}
        billingLoaded={billing.loaded}
        mode="manage"
        disabled={mutating}
        onSelectAccount={handleSelectAccount}
        onAddAlt={accountsState.addAlt}
        onRenameAccount={accountsState.renameAccount}
        onDeleteAlt={accountsState.deleteAlt}
        onAccountCreated={(created) => syncAccountIdInUrl(created.id)}
        onAccountDeleted={() => syncAccountIdInUrl(null)}
      />
      {isAltReadOnly && accountsState.selectedAccount ? (
        <AltReadOnlyBanner
          accountLabel={accountsState.selectedAccount.label}
          context="settings"
        />
      ) : null}
    </>
  );

  if (loadingCollections) {
    return (
      <div className="organize-workbench">
        {accountHeader}
        <div className="organize-empty-state" role="status" aria-live="polite">
          <Loader
            variant="dots"
            size={24}
            speed={1}
            label={`Loading ${platformLabel} collections…`}
          />
          <span>Loading {platformLabel} collections…</span>
        </div>
      </div>
    );
  }

  if (loadError && collections.length === 0) {
    return (
      <div className="organize-workbench">
        {accountHeader}
        <div className="x-empty-connect" role="alert">
          <h2>Couldn’t load {platformLabel} collections</h2>
          <p>{loadError}</p>
          <div className="import-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadCollections()}
            >
              Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (collections.length === 0) {
    return (
      <div className="organize-workbench">
        {accountHeader}
        <div className="x-empty-connect">
          <h2>
            {isAltSelected && accountsState.selectedAccount
              ? `No ${platformLabel} saves in “${accountsState.selectedAccount.label}” yet`
              : `No ${platformLabel} saves to organize yet`}
          </h2>
          <p>
            {platform === "instagram"
              ? "Import your Instagram JSON export first, then come back here to sort posts in Other and manage custom collections."
              : platform === "youtube"
                ? "Import your YouTube Google Takeout playlist CSVs or link a playlist first, then come back here to organize videos and manage custom collections."
                : platform === "pinterest"
                  ? "Import your Pinterest pins HTML export first, then come back here to organize boards and manage custom collections."
                  : platform === "tiktok"
                    ? "Import your TikTok user_data_tiktok.json export first, then come back here to move favorites from Other into your collections."
                    : "Connect your X account and sync your bookmarks first, then come back here to sort bookmarks in Other and manage custom collections."}
          </p>
          {!isAltReadOnly && (
            <div className="import-actions">
              <Link
                href={importHref}
                className="landing-btn-primary landing-btn-sm"
              >
                {platform === "instagram"
                  ? "Import Instagram saves"
                  : platform === "youtube"
                    ? "Import YouTube playlists"
                    : platform === "pinterest"
                      ? "Import Pinterest pins"
                      : platform === "tiktok"
                        ? "Import TikTok favorites"
                        : "Connect X"}
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="organize-workbench">
      {accountHeader}
      {(platform === "instagram" ||
        platform === "youtube" ||
        platform === "pinterest" ||
        platform === "tiktok") && (
        <ManualImportFreshness
          platform={platform}
          accountId={activeAccountId}
          variant="strip"
        />
      )}
      {(actionError || notice) && (
        <div
          className={`collection-feedback${actionError ? " is-error" : ""}`}
          role={actionError ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{actionError?.message ?? notice?.message}</span>
          <div className="collection-feedback-actions">
            {actionError?.isCollectionLimit && (
              <Link
                href="/settings/billing"
                className="collection-feedback-upgrade"
              >
                Upgrade to Pro
              </Link>
            )}
            {!actionError && notice?.undo && !isAltReadOnly && (
              <button
                type="button"
                className="collection-feedback-undo"
                disabled={mutating}
                onClick={() => {
                  const undo = notice.undo;
                  if (undo) {
                    void handleUndoMove(undo.collectionId, undo.itemId);
                  }
                }}
              >
                Undo
              </button>
            )}
            <button
              type="button"
              className="collection-feedback-dismiss"
              onClick={() => {
                setActionError(null);
                setNotice(null);
              }}
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <div className="organize-grid">
        <aside className="organize-collections-pane" aria-label={`${platformLabel} collections`}>
          <div className="organize-pane-head">
            <h2>Collections</h2>
            <Button
              type="button"
              size="sm"
              variant={createOpen ? "secondary" : "outline"}
              disabled={mutating || isAltReadOnly}
              title={
                isAltReadOnly
                  ? "Renew Saves Central Pro to create collections in this Alt account."
                  : undefined
              }
              onClick={() => {
                setCreateOpen((open) => !open);
                setNewCollectionName("");
                setActionError(null);
              }}
            >
              {createOpen ? "Close" : "+ New"}
            </Button>
          </div>

          {createOpen && !isAltReadOnly && (
            <form
              className="organize-create-form"
              onSubmit={handleCreateCollection}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setCreateOpen(false);
                  setNewCollectionName("");
                }
              }}
            >
              <input
                type="text"
                aria-label="New collection name"
                value={newCollectionName}
                onChange={(event) => setNewCollectionName(event.target.value)}
                maxLength={MAX_COLLECTION_NAME_LENGTH}
                placeholder="Collection name"
                autoFocus
                disabled={mutating}
                className="organize-input"
              />
              <Button
                type="submit"
                size="sm"
                disabled={mutating || newCollectionName.trim().length === 0}
              >
                {mutating ? "Creating…" : "Create collection"}
              </Button>
            </form>
          )}

          <ul className="organize-collection-list">
            {orderedCollections.map((collection) => {
              const isSelected = collection.id === selectedCollectionId;
              return (
                <li key={collection.id}>
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => handleSelectCollection(collection.id)}
                    className={`organize-collection-row${isSelected ? " is-active" : ""}`}
                  >
                    <span className="organize-collection-copy">
                      <span className="organize-collection-name">
                        {collection.name}
                      </span>
                      <span className="organize-collection-origin">
                        {formatCollectionOrigin(collection.source)}
                      </span>
                    </span>
                    <span className="organize-collection-count">
                      {countFormatter.format(collection.itemCount)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className="organize-posts-pane" aria-label="Collection items">
          {selectedCollection && (
            <div className="organize-posts-head">
              <div className="organize-posts-title-row">
                <div>
                  <h2>{selectedCollection.name}</h2>
                  <p className="organize-posts-subtitle">
                    {isOther
                      ? `Saved ${itemPlural} not in any collection. Pick a destination on any row or select several to sort them.`
                      : isManualCollection
                        ? `Custom collection · ${countFormatter.format(selectedCollection.itemCount)} ${selectedCollection.itemCount === 1 ? itemNoun : itemPlural}`
                        : `Imported collection · ${countFormatter.format(selectedCollection.itemCount)} ${selectedCollection.itemCount === 1 ? itemNoun : itemPlural}`}
                  </p>
                </div>

                {isManualCollection && activeManageMode === "idle" && (
                  <div className="collection-manage-actions">
                    {!isAltReadOnly && (
                      <button
                        type="button"
                        className="collection-manage-link"
                        disabled={mutating}
                        onClick={() => {
                          setManagedId(selectedCollection.id);
                          setRenameDraft(selectedCollection.name);
                          setManageMode("rename");
                          setActionError(null);
                        }}
                      >
                        Rename
                      </button>
                    )}
                    <button
                      type="button"
                      className="collection-manage-link is-danger"
                      disabled={mutating}
                      onClick={() => {
                        setManagedId(selectedCollection.id);
                        setManageMode("delete");
                        setActionError(null);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>

              {isManualCollection && activeManageMode === "rename" && (
                <form
                  className="collection-inline-form is-compact"
                  onSubmit={handleRenameSubmit}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setManageMode("idle");
                      setManagedId(null);
                    }
                  }}
                >
                  <input
                    type="text"
                    aria-label="Rename collection"
                    value={renameDraft}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    maxLength={MAX_COLLECTION_NAME_LENGTH}
                    autoFocus
                    disabled={mutating}
                    className="organize-input"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={mutating || renameDraft.trim().length === 0}
                  >
                    {mutating ? "Saving…" : "Save"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={mutating}
                    onClick={() => {
                      setManageMode("idle");
                      setManagedId(null);
                    }}
                  >
                    Cancel
                  </Button>
                </form>
              )}

              {isManualCollection && activeManageMode === "delete" && (
                <div className="collection-delete-confirm" role="alert">
                  <span>
                    Delete &ldquo;{selectedCollection.name}&rdquo;?
                    {selectedCollection.itemCount > 0
                      ? ` ${countFormatter.format(selectedCollection.itemCount)} ${selectedCollection.itemCount === 1 ? itemNoun : itemPlural} will return to Other.`
                      : ""}
                  </span>
                  <div className="collection-inline-actions">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={mutating}
                      onClick={handleConfirmDelete}
                    >
                      {mutating ? "Deleting…" : "Delete"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={mutating}
                      onClick={() => {
                        setManageMode("idle");
                        setManagedId(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              <div className="organize-toolbar">
                <input
                  type="search"
                  aria-label={`Search ${selectedCollection.name}`}
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Filter by caption, author, or #tag…"
                  className="organize-search-input"
                />

                {hasMixedBranches && (
                  <div
                    className="collection-branch-filter"
                    role="group"
                    aria-label="Filter items by source"
                  >
                    <button
                      type="button"
                      aria-pressed={sourceFilter === null}
                      className={`collection-branch-pill${sourceFilter === null ? " is-active" : ""}`}
                      onClick={() => {
                        setSourceFilter(null);
                        setPage(1);
                      }}
                    >
                      All{" "}
                      <span className="collection-branch-count">
                        {countFormatter.format(selectedCollection.itemCount)}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={sourceFilter === "import"}
                      className={`collection-branch-pill${sourceFilter === "import" ? " is-active" : ""}`}
                      onClick={() => {
                        setSourceFilter("import");
                        setPage(1);
                      }}
                    >
                      Imported{" "}
                      <span className="collection-branch-count">
                        {countFormatter.format(
                          selectedCollection.importedItemCount,
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={sourceFilter === "manual"}
                      className={`collection-branch-pill${sourceFilter === "manual" ? " is-active" : ""}`}
                      onClick={() => {
                        setSourceFilter("manual");
                        setPage(1);
                      }}
                    >
                      Added{" "}
                      <span className="collection-branch-count">
                        {countFormatter.format(
                          selectedCollection.manualItemCount,
                        )}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {isOther && visibleItems.length > 0 && !isAltReadOnly && (
                <div className="organize-bulk-bar">
                  <label className="organize-select-all">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAllOnPage}
                      disabled={mutating}
                    />
                    <span>
                      {selectedItemIds.length > 0
                        ? `${countFormatter.format(selectedItemIds.length)} selected`
                        : "Select all on page"}
                    </span>
                  </label>

                  {inlineCreateTarget || destinationCollections.length === 0 ? (
                    <form
                      className="organize-bulk-controls"
                      onSubmit={handleCreateTargetAndMove}
                    >
                      <input
                        type="text"
                        aria-label="New collection name for move"
                        value={inlineTargetName}
                        onChange={(event) =>
                          setInlineTargetName(event.target.value)
                        }
                        maxLength={MAX_COLLECTION_NAME_LENGTH}
                        placeholder="New collection name"
                        disabled={mutating}
                        className="organize-input"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          mutating || inlineTargetName.trim().length === 0
                        }
                      >
                        {mutating
                          ? "Moving…"
                          : selectedItemIds.length > 0
                            ? `Create & move (${selectedItemIds.length})`
                            : "Create & move first"}
                      </Button>
                      {destinationCollections.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={mutating}
                          onClick={() => {
                            setInlineCreateTarget(false);
                            setInlineTargetName("");
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                    </form>
                  ) : (
                    <div className="organize-bulk-controls">
                      <CollectionSelect
                        collections={destinationCollections}
                        value={effectiveTargetId}
                        onChange={setTargetCollectionId}
                        ariaLabel="Destination collection for selected items"
                        placeholder="Move selected to…"
                        disabled={mutating}
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          mutating ||
                          selectedItemIds.length === 0 ||
                          !effectiveTargetId
                        }
                        onClick={() =>
                          void handleMoveUnassigned(
                            selectedItemIds,
                            effectiveTargetId,
                          )
                        }
                      >
                        {mutating
                          ? "Moving…"
                          : selectedItemIds.length > 0 && effectiveTargetName
                            ? `Move ${selectedItemIds.length} to ${effectiveTargetName}`
                            : selectedItemIds.length > 0
                              ? `Move selected (${selectedItemIds.length})`
                              : "Move selected"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={mutating}
                        onClick={() => setInlineCreateTarget(true)}
                      >
                        + New
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {loadingItems ? (
            <div className="organize-list-message" role="status" aria-live="polite">
              Loading {itemPlural}…
            </div>
          ) : loadError ? (
            <div className="organize-list-message" role="alert">
              <span>{loadError}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  if (selectedCollectionId) {
                    void loadItems(selectedCollectionId, page, {
                      source: sourceFilter,
                      query: debouncedQuery,
                    });
                  }
                }}
              >
                Try again
              </Button>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="organize-list-message">
              {debouncedQuery
                ? `No ${itemPlural} match "${debouncedQuery}".`
                : isOther
                  ? `No ${itemPlural} left in Other.`
                  : platform === "tiktok" && selectedCollection?.source === "import"
                    ? "No videos in this collection yet. For private TikTok collections, collection names are preserved while their videos import into Other (unlike public collections)—select Other to move them here."
                    : `No ${itemPlural} in this collection yet.`}
            </div>
          ) : (
            <ul className="organize-post-list">
              {visibleItems.map((item) => {
                const permalink = item.canonical_url || item.url;
                const author =
                  item.owner_name ||
                  (item.owner_username ? `@${item.owner_username}` : null) ||
                  `${platformLabel} ${itemNoun}`;
                const snippet =
                  item.caption?.trim() ||
                  item.title?.trim() ||
                  `No caption stored for this ${itemNoun}.`;
                const savedLabel = formatSavedDate(item.saved_at);
                const checked = selectedItemIds.includes(item.id);
                const isManualItem = item.membership_source === "manual";
                const rowTarget =
                  rowTargets[item.id] &&
                  destinationCollections.some(
                    (c) => c.id === rowTargets[item.id],
                  )
                    ? rowTargets[item.id]
                    : "";

                return (
                  <li
                    key={item.id}
                    className={`organize-post-row${checked ? " is-selected" : ""}`}
                  >
                    {isOther && !isAltReadOnly && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${author}`}
                        checked={checked}
                        onChange={() => toggleItemSelection(item.id)}
                        disabled={mutating}
                        className="organize-row-checkbox"
                      />
                    )}

                    <div className="organize-post-body">
                      <div className="organize-post-meta">
                        <strong className="organize-post-author">
                          {author}
                        </strong>
                        {item.owner_username && item.owner_name && (
                          <span className="organize-post-handle">
                            @{item.owner_username}
                          </span>
                        )}
                        {savedLabel && (
                          <span className="organize-post-date">
                            {savedLabel}
                          </span>
                        )}
                        <a
                          href={permalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="organize-post-external"
                        >
                          Open
                        </a>
                      </div>
                      <p className="organize-post-snippet">{snippet}</p>
                    </div>

                    <div className="organize-post-actions">
                      {isOther ? (
                        !isAltReadOnly && destinationCollections.length > 0 ? (
                          <div className="organize-row-reassign">
                            <CollectionSelect
                              collections={destinationCollections}
                              value={rowTarget}
                              onChange={(nextId) =>
                                setRowTargets((current) => ({
                                  ...current,
                                  [item.id]: nextId,
                                }))
                              }
                              ariaLabel={`Choose collection for ${author}`}
                              placeholder="Move to…"
                              disabled={mutating}
                              compact
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={mutating || !rowTarget}
                              onClick={() =>
                                void handleMoveUnassigned([item.id], rowTarget)
                              }
                            >
                              Move
                            </Button>
                          </div>
                        ) : null
                      ) : isManualItem ? (
                        !isAltReadOnly ? (
                          <>
                            {destinationCollections.length > 0 && (
                              <div className="organize-row-reassign">
                                <CollectionSelect
                                  collections={destinationCollections}
                                  value={rowTarget}
                                  onChange={(nextId) =>
                                    setRowTargets((current) => ({
                                      ...current,
                                      [item.id]: nextId,
                                    }))
                                  }
                                  ariaLabel={`Move ${author} to collection`}
                                  placeholder="Move to…"
                                  disabled={mutating}
                                  compact
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={mutating || !rowTarget}
                                  onClick={() =>
                                    void handleReassignItem(item.id, rowTarget)
                                  }
                                >
                                  Move
                                </Button>
                              </div>
                            )}
                            <button
                              type="button"
                              className="collection-manage-link"
                              disabled={mutating}
                              onClick={() => {
                                if (selectedCollectionId) {
                                  void handleUndoMove(
                                    selectedCollectionId,
                                    item.id,
                                  );
                                }
                              }}
                            >
                              Return to Other
                            </button>
                          </>
                        ) : (
                          <span className="organize-imported-pill">Added</span>
                        )
                      ) : (
                        <span className="organize-imported-pill">Imported</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {activePageData && activePageData.totalPages > 1 && (
            <div className="organize-pagination">
              <span className="organize-pagination-meta">
                Page {countFormatter.format(activePageData.page)} of{" "}
                {countFormatter.format(activePageData.totalPages)} ·{" "}
                {countFormatter.format(activePageData.totalItems)}{" "}
                {activePageData.totalItems === 1 ? itemNoun : itemPlural}
              </span>
              <div className="organize-pagination-buttons">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || loadingItems}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= activePageData.totalPages || loadingItems}
                  onClick={() =>
                    setPage((p) =>
                      Math.min(activePageData.totalPages, p + 1),
                    )
                  }
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
