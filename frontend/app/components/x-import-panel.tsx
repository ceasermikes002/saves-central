"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  disconnectXAccount,
  getXConnectionStatus,
  startXConnect,
  syncXBookmarks,
  type XConnectionStatus,
} from "../lib/platforms/x-api";
import type { AccountSlot } from "../lib/saved-library-types";
import type { PlatformId } from "../platforms/platform-registry";

interface XImportPanelProps {
  onOpenLibrary: (platform: PlatformId) => void;
  accountId?: string | null;
  accountSlot?: AccountSlot;
  accountLabel?: string;
  isAltReadOnly?: boolean;
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function formatRemainingCooldown(iso: string | null): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return null;
  const mins = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return hours >= 1
    ? remMins > 0
      ? `${hours}h ${remMins}m`
      : `${hours}h`
    : `${mins}m`;
}

export function XImportPanel({
  onOpenLibrary,
  accountId,
  accountSlot = "main",
  accountLabel = "Main",
  isAltReadOnly = false,
}: XImportPanelProps) {
  const searchParams = useSearchParams();
  const oauthErrorParam = searchParams.get("x_error");
  const isAltSelected = accountSlot === "alt";

  const [status, setStatus] = useState<XConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    "connect" | "sync" | "disconnect" | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(oauthErrorParam);

  const loadStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getXConnectionStatus(signal, accountId);
        if (!signal?.aborted) {
          setStatus(next);
        }
      } catch (caught) {
        if (!signal?.aborted) {
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load X connection status.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [accountId],
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setStatus(null);
    setNotice(null);
    getXConnectionStatus(controller.signal, accountId)
      .then((next) => {
        if (!cancelled) {
          setStatus(next);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load X connection status.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [accountId]);

  useEffect(() => {
    if (!status?.syncInProgress) return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [status?.syncInProgress, loadStatus]);

  const handleConnect = async () => {
    if (isAltReadOnly) return;
    setBusyAction("connect");
    setError(null);
    setNotice(null);
    try {
      const authorizeUrl = await startXConnect(accountId);
      window.location.assign(authorizeUrl);
    } catch (caught) {
      setBusyAction(null);
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not start X OAuth connection.",
      );
    }
  };

  const handleSync = async () => {
    if (isAltReadOnly) return;
    setBusyAction("sync");
    setError(null);
    setNotice(null);
    try {
      const result = await syncXBookmarks(accountId);
      setNotice(
        result.newItems > 0
          ? `Synced ${result.newItems} new ${result.newItems === 1 ? "bookmark" : "bookmarks"} (${result.fetchedItems} checked).`
          : `Checked ${result.fetchedItems} recent bookmarks — everything is already up to date.`,
      );
      await loadStatus();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not sync X bookmarks.",
      );
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    setError(null);
    setNotice(null);
    try {
      await disconnectXAccount(accountId);
      setNotice(
        "Disconnected X. Previously synced bookmarks remain in your library.",
      );
      await loadStatus();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not disconnect your X account.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const countFormatter = new Intl.NumberFormat();
  const isBusy = busyAction !== null || Boolean(status?.syncInProgress);
  const needsReauth = status?.status === "reauth_required";
  const cooldownLabel =
    status && !status.canManualSync
      ? formatRemainingCooldown(status.nextManualSyncAt)
      : null;

  return (
    <section className="import-section" aria-labelledby="x-sync-heading">
      <div className="import-section-header">
        <h2 id="x-sync-heading" className="import-section-title">
          X Bookmark Sync
        </h2>
        <div className="import-format-badges">
          <Badge variant="outline" className="import-ext-badge">
            OAuth 2.0
          </Badge>
          {status?.connected && (
            <Badge
              variant={needsReauth ? "outline" : "secondary"}
              className={
                needsReauth ? "import-warning-badge" : "import-ready-badge"
              }
            >
              {needsReauth
                ? "Reconnect needed"
                : status.syncInProgress
                  ? "Syncing…"
                  : "Connected"}
            </Badge>
          )}
        </div>
      </div>

      <div className="import-card x-import-card">
        {loading ? (
          <div className="x-import-loading" role="status" aria-live="polite">
            <Loader
              variant="dots"
              size={20}
              speed={1}
              label="Checking X connection…"
            />
            <span>Checking X connection status…</span>
          </div>
        ) : (
          <>
            <div className="x-import-overview">
              <h3>
                {status?.connected
                  ? status.xUsername
                    ? `Connected as @${status.xUsername}`
                    : "X account connected"
                  : "Sync bookmarks directly from X"}
              </h3>
              <p>
                {status?.connected
                  ? "Your bookmarks are stored locally in Saves Central and served from your database rather than querying X on every visit."
                  : "Connect your X account once to import your bookmarks locally. Saves Central refreshes automatically every 14 days, and you can trigger a manual sync once every 24 hours."}
              </p>
            </div>

            {status?.connected && (
              <div className="import-summary-grid" aria-label="X sync summary">
                <div className="import-summary-stat">
                  <span className="import-summary-label">Saved bookmarks</span>
                  <span className="import-summary-value">
                    {countFormatter.format(status.totalSavedItems)}
                  </span>
                </div>
                <div className="import-summary-stat">
                  <span className="import-summary-label">Last synced</span>
                  <span className="import-summary-value x-summary-date">
                    {formatDateTime(status.lastSyncedAt) ?? "Pending"}
                  </span>
                </div>
                <div className="import-summary-stat">
                  <span className="import-summary-label">Next auto-sync</span>
                  <span className="import-summary-value x-summary-date">
                    {formatDateTime(status.nextScheduledSyncAt) ?? "—"}
                  </span>
                </div>
              </div>
            )}

            {error && (
              <p className="import-error" role="alert" aria-live="polite">
                {error}
              </p>
            )}

            {!error && status?.lastSyncError && (
              <p className="import-error" role="alert" aria-live="polite">
                Last sync error: {status.lastSyncError}
              </p>
            )}

            {!error && notice && (
              <p className="import-notice" role="status" aria-live="polite">
                {notice}
              </p>
            )}

            {isAltSelected && (!status?.connected || needsReauth) && (
              <p className="x-alt-switch-note">
                <strong>Connecting your {accountLabel} X account:</strong> Make
                sure you are signed into your second X account on{" "}
                <strong>x.com</strong> before clicking Connect so X authorizes
                the right handle.
              </p>
            )}

            {status?.configured === false && (
              <p className="import-error" role="alert">
                Backend X OAuth is not configured. Set <code>X_CLIENT_ID</code>{" "}
                and <code>X_CLIENT_SECRET</code> in <code>backend/.env</code>.
              </p>
            )}

            <div className="import-actions">
              {!status?.connected || needsReauth ? (
                <Button
                  type="button"
                  disabled={
                    isBusy || status?.configured === false || isAltReadOnly
                  }
                  onClick={handleConnect}
                  className="import-primary-button"
                >
                  {busyAction === "connect"
                    ? "Redirecting to X…"
                    : needsReauth
                      ? isAltSelected
                        ? `Reconnect X (${accountLabel})`
                        : "Reconnect X account"
                      : isAltSelected
                        ? `Connect X (${accountLabel})`
                        : "Connect X account"}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    disabled={!status.canManualSync || isBusy || isAltReadOnly}
                    onClick={handleSync}
                    className="import-primary-button"
                  >
                    {status.syncInProgress || busyAction === "sync"
                      ? "Syncing bookmarks…"
                      : cooldownLabel
                        ? `Manual sync available in ${cooldownLabel}`
                        : "Sync now"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onOpenLibrary("x")}
                    className="import-secondary-button"
                  >
                    Open X library
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={handleDisconnect}
                    className="import-clear-button"
                  >
                    {busyAction === "disconnect"
                      ? "Disconnecting…"
                      : "Disconnect"}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      <details className="import-guide">
        <summary className="import-guide-summary">
          How X bookmark sync works
        </summary>
        <ol className="import-guide-steps">
          <li>
            Initial connect imports up to X’s API cap of your 800 most recent
            bookmarks and stores them locally in PostgreSQL.
          </li>
          <li>
            A background worker automatically checks for new bookmarks every{" "}
            {status?.autoSyncIntervalDays ?? 14} days; you can also trigger a
            manual refresh once every {status?.manualSyncCooldownHours ?? 24}{" "}
            hours.
          </li>
          <li>
            X Premium bookmark folders are imported automatically. For
            non-Premium accounts, all bookmarks land in Other where you can
            organize them into custom Saves Central collections.
          </li>
        </ol>
        <p className="import-guide-body">
          Tokens are encrypted at rest and you can disconnect X anytime.{" "}
          <Link
            href="/guides/sync-x-bookmarks"
            className="settings-inline-link"
          >
            Read the full X bookmark sync guide →
          </Link>
        </p>
      </details>
    </section>
  );
}
