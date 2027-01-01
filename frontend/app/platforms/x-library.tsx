"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { CollectionNavigation } from "../components/collection-navigation";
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
import { XPost } from "../components/platforms/x-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSharedBillingStatus } from "../hooks/use-billing-status";
import {
  syncAccountIdInUrl,
  usePlatformAccounts,
} from "../hooks/use-platform-accounts";
import { useSavedLibrary } from "../hooks/use-saved-library";
import {
  getXConnectionStatus,
  startXConnect,
  syncXBookmarks,
  xLibraryApi,
  type XConnectionStatus,
} from "../lib/platforms/x-api";
import {
  ApiRequestError,
  clearApiResponseCache,
} from "../lib/saved-library-api";

function formatStatusError(caught: unknown): string {
  if (caught instanceof ApiRequestError) {
    return `Could not load X connection status (${caught.status}).`;
  }
  if (caught instanceof Error && caught.message.trim()) {
    return caught.message;
  }
  return "Could not load X connection status.";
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

export function XLibrary() {
  const searchParams = useSearchParams();
  const initialAccountId =
    searchParams.get("account_id") ?? searchParams.get("accountId");

  const billing = useSharedBillingStatus();
  const accountsState = usePlatformAccounts({
    platform: "x",
    initialAccountId,
  });
  const activeAccountId = accountsState.queryAccountId;
  const mutationAccountId = accountsState.selectedAccount?.id ?? activeAccountId;
  const isAltSelected = accountsState.selectedAccount?.slot === "alt";
  const isAltReadOnly =
    isAltSelected && billing.loaded && !billing.multiAccountEnabled;

  const library = useSavedLibrary(xLibraryApi, activeAccountId);
  const search = usePlatformSearch("x", activeAccountId);
  const { retry: retryLibrary } = library;
  const [status, setStatus] = useState<XConnectionStatus | null>(null);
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
        const next = await getXConnectionStatus(signal, activeAccountId);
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
    getXConnectionStatus(controller.signal, activeAccountId)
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

  const handleRetryStatus = () => {
    setLoadingStatus(true);
    setStatusError(null);
    void refreshStatus();
    if (library.error) {
      retryLibrary();
    }
  };

  const handleConnect = async () => {
    if (isAltReadOnly) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const authorizeUrl = await startXConnect(mutationAccountId);
      window.location.assign(authorizeUrl);
    } catch (caught) {
      setActionBusy(false);
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not start X authorization.",
      );
    }
  };

  const handleSyncNow = async () => {
    if (isAltReadOnly) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const result = await syncXBookmarks(mutationAccountId);
      setActionMessage(
        result.newItems > 0
          ? `Synced ${result.newItems} new ${result.newItems === 1 ? "bookmark" : "bookmarks"}.`
          : "Your X bookmarks are already up to date.",
      );
      await refreshStatus();
      library.retry();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not sync your X bookmarks.",
      );
      await refreshStatus();
    } finally {
      setActionBusy(false);
    }
  };

  const selectedCollection = library.selectedCollection;
  const numberFormatter = new Intl.NumberFormat();
  const isSyncing = Boolean(status?.syncInProgress || actionBusy);
  const cooldownLabel =
    status && !status.canManualSync && status.nextManualSyncAt
      ? formatRelativeTimeUntil(status.nextManualSyncAt)
      : null;
  const needsReauth = status?.status === "reauth_required";
  const hasSavedItems =
    library.collections.length > 0 || (status?.totalSavedItems ?? 0) > 0;
  const nextAutoSyncLabel = formatDateLabel(status?.nextScheduledSyncAt ?? null);
  const showStatusErrorCard =
    !loadingStatus && status === null && Boolean(statusError) && !hasSavedItems;
  const bannerError =
    actionError ??
    (!showStatusErrorCard ? statusError : null) ??
    (status?.lastSyncError ? `Last sync issue: ${status.lastSyncError}` : null);

  const settingsHref =
    isAltSelected && accountsState.selectedAccount
      ? `/settings/x?accountId=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/settings/x";
  const importHref =
    isAltSelected && accountsState.selectedAccount
      ? `/library?view=import&platform=x&account_id=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/library?view=import&platform=x";

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">
              X{status?.xUsername ? ` · @${status.xUsername}` : ""}
            </p>
            <PlatformAccountSwitcher
              platform="x"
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
          </div>
          <h1>{selectedCollection?.name ?? "Saved bookmarks"}</h1>
          {selectedCollection?.id === "other" && (
            <p className="library-heading-note">
              Bookmarks not in any collection.{" "}
              <Link href={settingsHref} className="library-heading-note-link">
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
                  disabled={actionBusy || isAltReadOnly}
                  onClick={handleConnect}
                  className="import-primary-button"
                >
                  Reconnect X
                </Button>
              ) : (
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
                        ? `Manual sync is limited to once every ${status.manualSyncCooldownHours} hours (available in ${cooldownLabel}).`
                        : "Check X for new bookmarks"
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
            onSelect={(collectionId) => {
              if (search.isSearchActive) {
                search.clearSearch();
              }
              library.selectCollection(collectionId);
            }}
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
            {showStatusErrorCard ? (
              <div className="x-empty-connect" role="alert">
                <h2>Couldn’t check X connection status</h2>
                <p>{statusError}</p>
                <div className="import-actions">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRetryStatus}
                  >
                    Try again
                  </Button>
                </div>
              </div>
            ) : !loadingStatus &&
              status !== null &&
              !status.connected &&
              !hasSavedItems ? (
              <div className="x-empty-connect">
                <h2>Connect X to sync your bookmarks</h2>
                <p>
                  Saves Central imports up to X’s 800 most recent bookmarks into
                  your library, refreshes automatically every{" "}
                  {status?.autoSyncIntervalDays ?? 14} days, and lets you
                  manually sync once every{" "}
                  {status?.manualSyncCooldownHours ?? 24} hours.
                </p>
                <p className="x-empty-subnote">
                  X Premium folders import automatically; free accounts land in{" "}
                  <strong>Other</strong> so you can organize them into custom
                  collections.
                </p>
                {isAltSelected && (
                  <p className="x-alt-switch-note">
                    Connecting an Alt X account: make sure you are signed into
                    your second X account on <strong>x.com</strong> before
                    clicking Connect.
                  </p>
                )}
                <div className="import-actions">
                  <Button
                    type="button"
                    disabled={
                      actionBusy || status?.configured === false || isAltReadOnly
                    }
                    onClick={handleConnect}
                    className="import-primary-button"
                  >
                    {actionBusy
                      ? "Redirecting to X…"
                      : isAltSelected && accountsState.selectedAccount
                        ? `Connect X (${accountsState.selectedAccount.label})`
                        : "Connect X account"}
                  </Button>
                </div>
                {status?.configured === false && (
                  <p className="import-error" role="alert">
                    Set <code>X_CLIENT_ID</code> and{" "}
                    <code>X_CLIENT_SECRET</code> in the backend environment to
                    enable X OAuth.
                  </p>
                )}
              </div>
            ) : status?.syncInProgress && !hasSavedItems ? (
              <div
                className="x-empty-connect"
                role="status"
                aria-live="polite"
              >
                <Loader
                  variant="dots"
                  size={32}
                  speed={1}
                  label="Importing your X bookmarks…"
                />
                <h2>Importing your X bookmarks…</h2>
                <p>
                  Fetching your saved posts from X and storing them locally.
                  This page will update automatically when finished.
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
                    ? "Loading bookmarks…"
                    : "No X bookmarks saved yet."
                }
                emptyDescription={
                  library.loadingCollections
                    ? undefined
                    : "Sync your X account from Import & sync to bring your bookmarks into your library."
                }
                emptyAction={
                  library.loadingCollections || isAltReadOnly ? undefined : (
                    <Link
                      href={importHref}
                      className="landing-btn-primary landing-btn-sm"
                    >
                      Open Import &amp; sync
                    </Link>
                  )
                }
                emptyItemsMessage={
                  selectedCollection?.id === "other"
                    ? "Bookmarks outside custom folders appear here. Organize them anytime under Settings → X."
                    : selectedCollection?.source === "manual"
                      ? "Add bookmarks to this custom collection under Settings → X."
                      : "Bookmarks in this folder will appear here after syncing."
                }
                onRetry={library.retry}
                onNavigate={library.navigate}
                renderItem={(post) => <XPost key={post.id} post={post} />}
              />
            )}
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved bookmarks"
                : "Your X bookmarks"}
            </span>
            <span>
              {library.pageData && library.pageData.totalPages > 0
                ? `Page ${numberFormatter.format(library.pageData.page)} of ${numberFormatter.format(library.pageData.totalPages)}`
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
