"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { CollectionNavigation } from "../components/collection-navigation";
import { ManualImportFreshness } from "../components/manual-import-freshness";
import {
  AltReadOnlyBanner,
  PlatformAccountSwitcher,
} from "../components/platform-account-switcher";
import {
  PlatformSearchBar,
  PlatformSearchFooter,
  PlatformSearchResults,
  usePlatformSearch,
} from "../components/platform-search";
import { YouTubePost } from "../components/platforms/youtube-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSharedBillingStatus } from "../hooks/use-billing-status";
import {
  syncAccountIdInUrl,
  usePlatformAccounts,
} from "../hooks/use-platform-accounts";
import { useSavedLibrary } from "../hooks/use-saved-library";
import {
  getYouTubeSyncStatus,
  syncAllYouTubePlaylists,
  youtubeLibraryApi,
  type YouTubeSyncStatus,
} from "../lib/platforms/youtube-api";
import {
  ApiRequestError,
  clearApiResponseCache,
} from "../lib/saved-library-api";

function formatStatusError(caught: unknown): string {
  if (caught instanceof ApiRequestError) {
    return `Could not load YouTube sync status (${caught.status}).`;
  }
  if (caught instanceof Error && caught.message.trim()) {
    return caught.message;
  }
  return "Could not load YouTube sync status.";
}

function formatRelativeTimeUntil(isoDate: string): string | null {
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return null;
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 1) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${totalMinutes}m`;
}

function formatDateLabel(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    parsed,
  );
}

export function YouTubeLibrary() {
  const searchParams = useSearchParams();
  const initialAccountId =
    searchParams.get("account_id") ?? searchParams.get("accountId");

  const billing = useSharedBillingStatus();
  const accountsState = usePlatformAccounts({
    platform: "youtube",
    initialAccountId,
  });
  const activeAccountId = accountsState.queryAccountId;
  const mutationAccountId = accountsState.selectedAccount?.id ?? activeAccountId;
  const isAltSelected = accountsState.selectedAccount?.slot === "alt";
  const isAltReadOnly =
    isAltSelected && billing.loaded && !billing.multiAccountEnabled;

  const library = useSavedLibrary(youtubeLibraryApi, activeAccountId);
  const search = usePlatformSearch("youtube", activeAccountId);
  const { retry: retryLibrary } = library;

  const [status, setStatus] = useState<YouTubeSyncStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const wasSyncingRef = useRef(false);

  const handleSelectAccount = (accountId: string) => {
    const target = accountsState.accounts.find((a) => a.id === accountId);
    accountsState.selectAccount(accountId);
    syncAccountIdInUrl(target?.slot === "alt" ? accountId : null);
    setActionError(null);
    setActionMessage(null);
  };

  const refreshStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getYouTubeSyncStatus(signal, activeAccountId);
        if (signal?.aborted) return;
        const finishedSync = wasSyncingRef.current && !next.syncInProgress;
        wasSyncingRef.current = next.syncInProgress;
        setStatus(next);
        setStatusError(null);
        if (finishedSync) {
          clearApiResponseCache();
          retryLibrary();
        }
      } catch (caught) {
        if (!signal?.aborted) {
          setStatusError(formatStatusError(caught));
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingStatus(false);
        }
      }
    },
    [activeAccountId, retryLibrary],
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    wasSyncingRef.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingStatus(true);
    setStatus(null);
    setStatusError(null);
    getYouTubeSyncStatus(controller.signal, activeAccountId)
      .then((next) => {
        if (cancelled) return;
        wasSyncingRef.current = next.syncInProgress;
        setStatus(next);
        setStatusError(null);
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setStatusError(formatStatusError(caught));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingStatus(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeAccountId]);

  useEffect(() => {
    if (!status?.syncInProgress) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void refreshStatus(controller.signal);
    }, 2500);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [status?.syncInProgress, refreshStatus]);

  const handleSyncNow = async () => {
    if (isAltReadOnly) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const result = await syncAllYouTubePlaylists(mutationAccountId);
      setActionMessage(
        result.newItems > 0
          ? `Synced ${result.newItems} new ${result.newItems === 1 ? "video" : "videos"} across ${result.syncedPlaylists} ${result.syncedPlaylists === 1 ? "playlist" : "playlists"}.`
          : "Your linked YouTube playlists are already up to date.",
      );
      clearApiResponseCache();
      await refreshStatus();
      library.retry();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not sync your YouTube playlists.",
      );
      await refreshStatus();
    } finally {
      setActionBusy(false);
    }
  };

  const handleSelectCollection = (collectionId: string) => {
    if (search.isSearchActive) {
      search.clearSearch();
    }
    library.selectCollection(collectionId);
  };

  const selectedCollection = library.selectedCollection;
  const isOther = selectedCollection?.id === "other";
  const numberFormatter = new Intl.NumberFormat();
  const isConnected = Boolean(status?.connected);
  const isSyncing = Boolean(status?.syncInProgress || actionBusy);
  const cooldownLabel =
    status && !status.canManualSync && status.nextManualSyncAt
      ? formatRelativeTimeUntil(status.nextManualSyncAt)
      : null;
  const hasSavedItems =
    library.collections.length > 0 || (status?.totalSavedItems ?? 0) > 0;
  const nextAutoSyncLabel = isConnected
    ? formatDateLabel(status?.nextScheduledSyncAt ?? null)
    : null;
  const bannerError =
    actionError ??
    statusError ??
    (status?.lastSyncError ? `Last sync issue: ${status.lastSyncError}` : null);

  const settingsHref =
    isAltSelected && accountsState.selectedAccount
      ? `/settings/youtube?accountId=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/settings/youtube";
  const importHref =
    isAltSelected && accountsState.selectedAccount
      ? `/library?view=import&platform=youtube&account_id=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/library?view=import&platform=youtube";

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">
              YouTube
              {isConnected && status
                ? ` · ${numberFormatter.format(status.playlistCount)} ${status.playlistCount === 1 ? "playlist" : "playlists"} synced`
                : ""}
            </p>
            <PlatformAccountSwitcher
              platform="youtube"
              accounts={accountsState.accounts}
              selectedAccount={accountsState.selectedAccount}
              loading={accountsState.loading}
              mutating={accountsState.mutating}
              multiAccountEnabled={billing.multiAccountEnabled}
              billingLoaded={billing.loaded}
              mode="compact"
              onSelectAccount={handleSelectAccount}
              onAddAlt={accountsState.addAlt}
              onAccountCreated={(created) => syncAccountIdInUrl(created.id)}
            />
            {!loadingStatus && !isConnected && (
              <ManualImportFreshness
                platform="youtube"
                accountId={activeAccountId}
                variant="inline"
              />
            )}
          </div>
          <h1>{selectedCollection?.name ?? "Saved videos"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Saved videos not in any playlist.{" "}
              <Link href={settingsHref} className="library-heading-note-link">
                Organize in Settings
              </Link>
            </p>
          )}
        </div>

        <div className="library-header-right">
          {isConnected && status && (
            <div className="library-sync-controls x-sync-controls">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!status.canManualSync || isSyncing || isAltReadOnly}
                onClick={handleSyncNow}
                title={
                  isAltReadOnly
                    ? "Renew Saves Central Pro to sync this Alt account."
                    : cooldownLabel
                      ? `Manual sync is limited to ${
                          status.manualSyncCooldownHours === 1
                            ? "once per hour"
                            : `once every ${status.manualSyncCooldownHours} hours`
                        } (available in ${cooldownLabel}).`
                      : "Check linked YouTube playlists for new videos"
                }
              >
                {isSyncing
                  ? "Syncing…"
                  : cooldownLabel
                    ? `Sync in ${cooldownLabel}`
                    : "Sync now"}
              </Button>
            </div>
          )}

          <CollectionNavigation
            collections={library.collections}
            selectedId={library.selectedCollectionId}
            loading={library.loadingCollections}
            onSelect={handleSelectCollection}
          />
        </div>
      </header>

      {isAltReadOnly && accountsState.selectedAccount ? (
        <div className="library-banner-strip">
          <AltReadOnlyBanner
            accountLabel={accountsState.selectedAccount.label}
            context="library"
          />
        </div>
      ) : null}

      {hasSavedItems && <PlatformSearchBar search={search} />}

      {(bannerError || actionMessage) && (
        <div className="library-status-banner-wrap x-status-banner-wrap">
          {bannerError ? (
            <p
              className="import-error library-status-banner x-status-banner"
              role="alert"
            >
              {bannerError}
            </p>
          ) : actionMessage ? (
            <p
              className="import-notice library-status-banner x-status-banner"
              role="status"
            >
              {actionMessage}
            </p>
          ) : null}
        </div>
      )}

      {search.isSearchActive ? (
        <>
          <PlatformSearchResults search={search} />
          <PlatformSearchFooter search={search} />
        </>
      ) : (
        <>
          <div className="viewer-stage">
            {status?.syncInProgress && !hasSavedItems ? (
              <div
                className="library-empty-state-card x-empty-connect"
                role="status"
                aria-live="polite"
              >
                <Loader
                  variant="dots"
                  size={32}
                  speed={1}
                  label="Importing your YouTube playlists…"
                />
                <h2>Importing your YouTube playlists…</h2>
                <p>
                  Fetching videos from your linked playlists and storing them
                  locally. This page will update automatically when finished.
                </p>
              </div>
            ) : (
              <SavedPostViewer
                item={library.currentItem}
                pageData={library.pageData}
                itemIndex={library.itemIndex}
                loading={library.loadingItems || library.loadingCollections}
                error={library.error}
                emptyMessage={
                  library.loadingCollections
                    ? "Loading playlists…"
                    : isAltSelected && accountsState.selectedAccount
                      ? `No YouTube saves in “${accountsState.selectedAccount.label}” yet.`
                      : "No YouTube saves yet."
                }
                emptyDescription={
                  library.loadingCollections
                    ? undefined
                    : "Link any public or unlisted YouTube playlist to import and auto-sync your saved videos for keyword and AI search. Google Takeout CSV is also available for private Watch Later."
                }
                emptyAction={
                  library.loadingCollections || isAltReadOnly ? undefined : (
                    <Link
                      href={importHref}
                      className="landing-btn-primary landing-btn-sm"
                    >
                      Link YouTube playlist
                    </Link>
                  )
                }
                emptyItemsMessage={
                  isOther
                    ? "Videos outside playlists appear here. Organize them anytime under Settings → YouTube."
                    : selectedCollection?.source === "manual"
                      ? "Add videos to this custom collection under Settings → YouTube."
                      : "No videos were found in this playlist."
                }
                onRetry={library.retry}
                onNavigate={library.navigate}
                renderItem={(video) => <YouTubePost key={video.id} post={video} />}
              />
            )}
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved videos"
                : "Your YouTube playlists"}
            </span>
            <span>
              {library.pageData && library.pageData.totalPages > 0
                ? nextAutoSyncLabel
                  ? `Page ${numberFormatter.format(library.pageData.page)} of ${numberFormatter.format(library.pageData.totalPages)} · Next auto-sync: ${nextAutoSyncLabel}`
                  : `Page ${numberFormatter.format(library.pageData.page)} of ${numberFormatter.format(library.pageData.totalPages)}`
                : nextAutoSyncLabel
                  ? `Next auto-sync: ${nextAutoSyncLabel}`
                  : ""}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
