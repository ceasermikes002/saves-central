"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { CollectionNavigation } from "../components/collection-navigation";
import { ManualImportFreshness } from "../components/manual-import-freshness";
import {
  PlatformSearchBar,
  PlatformSearchFooter,
  PlatformSearchResults,
  usePlatformSearch,
} from "../components/platform-search";
import { PinterestPost } from "../components/platforms/pinterest-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import {
  PINTEREST_OAUTH_UI_ENABLED,
  getPinterestConnectionStatus,
  pinterestLibraryApi,
  startPinterestConnect,
  syncPinterestPins,
  type PinterestConnectionStatus,
} from "../lib/platforms/pinterest-api";
import { clearApiResponseCache } from "../lib/saved-library-api";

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

export function PinterestLibrary() {
  const searchParams = useSearchParams();
  const justConnected =
    PINTEREST_OAUTH_UI_ENABLED &&
    searchParams.get("pinterest_connected") === "1";

  const library = useSavedLibrary(pinterestLibraryApi);
  const search = usePlatformSearch("pinterest");
  const { retry: retryLibrary } = library;

  const [status, setStatus] = useState<PinterestConnectionStatus | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(
    justConnected
      ? "Pinterest connected — syncing your boards and pins now."
      : null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const wasSyncingRef = useRef(justConnected);

  const refreshStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getPinterestConnectionStatus(signal);
        if (signal?.aborted) return;
        const finishedSync = wasSyncingRef.current && !next.syncInProgress;
        wasSyncingRef.current = next.syncInProgress;
        setStatus(next);
        if (finishedSync) {
          clearApiResponseCache();
          retryLibrary();
        }
      } catch {
        // Keep library usable via HTML imports even if status check fails.
      }
    },
    [retryLibrary],
  );

  useEffect(() => {
    if (!PINTEREST_OAUTH_UI_ENABLED) return;
    const controller = new AbortController();
    let cancelled = false;
    getPinterestConnectionStatus(controller.signal)
      .then((next) => {
        if (cancelled) return;
        const finishedSync = wasSyncingRef.current && !next.syncInProgress;
        wasSyncingRef.current = next.syncInProgress;
        setStatus(next);
        if (finishedSync) {
          clearApiResponseCache();
          retryLibrary();
        }
      })
      .catch(() => {
        // Keep library usable via HTML imports even if status check fails.
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [retryLibrary]);

  useEffect(() => {
    if (!PINTEREST_OAUTH_UI_ENABLED || !status?.syncInProgress) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void refreshStatus(controller.signal);
    }, 2500);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [status?.syncInProgress, refreshStatus]);

  const handleConnect = async () => {
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const authorizeUrl = await startPinterestConnect();
      window.location.assign(authorizeUrl);
    } catch (caught) {
      setActionBusy(false);
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not start Pinterest authorization.",
      );
    }
  };

  const handleSyncNow = async () => {
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const result = await syncPinterestPins();
      setActionMessage(
        `Synced ${result.fetchedItems} ${result.fetchedItems === 1 ? "pin" : "pins"} across ${result.importedCollections} ${result.importedCollections === 1 ? "board" : "boards"}.`,
      );
      await refreshStatus();
      retryLibrary();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not sync your Pinterest pins.",
      );
      await refreshStatus();
    } finally {
      setActionBusy(false);
    }
  };

  const selectedCollection = library.selectedCollection;
  const isOther = selectedCollection?.id === "other";
  const numberFormatter = new Intl.NumberFormat();
  const isSyncing = Boolean(status?.syncInProgress || actionBusy);
  const needsReauth = status?.status === "reauth_required";
  const cooldownLabel =
    status && !status.canManualSync && status.nextManualSyncAt
      ? formatRelativeTimeUntil(status.nextManualSyncAt)
      : null;
  const bannerError =
    actionError ??
    (status?.lastSyncError ? `Last sync issue: ${status.lastSyncError}` : null);

  const handleSelectCollection = (collectionId: string) => {
    if (search.isSearchActive) {
      search.clearSearch();
    }
    library.selectCollection(collectionId);
  };

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">
              Pinterest
              {status?.pinterestUsername
                ? ` · @${status.pinterestUsername}`
                : ""}
            </p>
            {!status?.connected && (
              <ManualImportFreshness platform="pinterest" variant="inline" />
            )}
          </div>
          <h1>{selectedCollection?.name ?? "Saved pins"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Saved pins not assigned to a board.{" "}
              <Link
                href="/settings/pinterest"
                className="library-heading-note-link"
              >
                Organize in Settings
              </Link>
            </p>
          )}
        </div>

        <div className="library-header-right">
          {status?.connected && (
            <div className="x-sync-controls">
              {needsReauth ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={actionBusy}
                  onClick={handleConnect}
                  className="import-primary-button"
                >
                  Reconnect Pinterest
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!status.canManualSync || isSyncing}
                  onClick={handleSyncNow}
                  title={
                    cooldownLabel
                      ? `Manual sync available in ${cooldownLabel}.`
                      : "Sync boards and pins from Pinterest"
                  }
                >
                  {isSyncing
                    ? "Syncing…"
                    : cooldownLabel
                      ? `Sync in ${cooldownLabel}`
                      : "Sync now"}
                </Button>
              )}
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

      <PlatformSearchBar search={search} />

      {(bannerError || actionMessage) && (
        <div className="x-status-banner-wrap">
          {bannerError ? (
            <p className="import-error x-status-banner" role="alert">
              {bannerError}
            </p>
          ) : actionMessage ? (
            <p className="import-notice x-status-banner" role="status">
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
            {status?.connected &&
            status.syncInProgress &&
            library.collections.length === 0 ? (
              <div className="x-empty-connect" role="status" aria-live="polite">
                <Loader
                  variant="dots"
                  size={24}
                  speed={1}
                  label="Syncing Pinterest boards and pins…"
                />
                <h2>Syncing your Pinterest boards…</h2>
                <p>
                  We’re fetching your boards and pins from Pinterest now. They
                  will appear here automatically in a moment.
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
                    ? "Loading boards…"
                    : "No Pinterest pins yet."
                }
                emptyDescription={
                  library.loadingCollections
                    ? undefined
                    : status?.configured
                      ? "Connect your Pinterest account to sync your boards and pins automatically, or upload an HTML export."
                      : "Request your Pinterest data export, unzip the pinterest folder, and upload the HTML files from pins/ (such as 0001.html) to browse your boards here."
                }
                emptyAction={
                  library.loadingCollections ? undefined : (
                    <div className="import-actions">
                      {status?.configured && !status.connected && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={actionBusy}
                          onClick={handleConnect}
                          className="import-primary-button"
                        >
                          {actionBusy
                            ? "Redirecting to Pinterest…"
                            : "Connect Pinterest"}
                        </Button>
                      )}
                      <Link
                        href="/library?view=import&platform=pinterest"
                        className={
                          status?.configured && !status.connected
                            ? "landing-btn-secondary landing-btn-sm"
                            : "landing-btn-primary landing-btn-sm"
                        }
                      >
                        {status?.configured && !status.connected
                          ? "Or import HTML export"
                          : "Import Pinterest pins"}
                      </Link>
                    </div>
                  )
                }
                emptyItemsMessage={
                  isOther
                    ? "Pins outside boards appear here. Organize them anytime under Settings → Pinterest."
                    : selectedCollection?.source === "manual"
                      ? "Add pins to this custom collection under Settings → Pinterest."
                      : "No pins were found in this board."
                }
                onRetry={library.retry}
                onNavigate={library.navigate}
                renderItem={(pin) => <PinterestPost key={pin.id} post={pin} />}
              />
            )}
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved pins"
                : "Your Pinterest boards"}
            </span>
            <span>
              {library.pageData && library.pageData.totalPages > 0
                ? `Page ${numberFormatter.format(library.pageData.page)} of ${numberFormatter.format(library.pageData.totalPages)}`
                : ""}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
