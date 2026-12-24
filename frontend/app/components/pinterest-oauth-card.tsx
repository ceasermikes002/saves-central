"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  disconnectPinterestAccount,
  getPinterestConnectionStatus,
  startPinterestConnect,
  syncPinterestPins,
  type PinterestConnectionStatus,
} from "../lib/platforms/pinterest-api";
import type { PlatformId } from "../platforms/platform-registry";

interface PinterestOAuthCardProps {
  onOpenLibrary: (platform: PlatformId) => void;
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

export function PinterestOAuthCard({ onOpenLibrary }: PinterestOAuthCardProps) {
  const searchParams = useSearchParams();
  const oauthErrorParam = searchParams.get("pinterest_error");

  const [status, setStatus] = useState<PinterestConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    "connect" | "sync" | "disconnect" | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(oauthErrorParam);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getPinterestConnectionStatus(signal);
      if (!signal?.aborted) {
        setStatus(next);
      }
    } catch (caught) {
      if (!signal?.aborted) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not load Pinterest connection status.",
        );
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    getPinterestConnectionStatus(controller.signal)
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
              : "Could not load Pinterest connection status.",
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
  }, []);

  useEffect(() => {
    if (!status?.syncInProgress) return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [status?.syncInProgress, loadStatus]);

  const handleConnect = async () => {
    setBusyAction("connect");
    setError(null);
    setNotice(null);
    try {
      const authorizeUrl = await startPinterestConnect();
      window.location.assign(authorizeUrl);
    } catch (caught) {
      setBusyAction(null);
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not start Pinterest OAuth connection.",
      );
    }
  };

  const handleSync = async () => {
    setBusyAction("sync");
    setError(null);
    setNotice(null);
    try {
      const result = await syncPinterestPins();
      setNotice(
        `Synced ${result.fetchedItems} ${result.fetchedItems === 1 ? "pin" : "pins"} across ${result.importedCollections} ${result.importedCollections === 1 ? "board" : "boards"}.`,
      );
      await loadStatus();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not sync Pinterest boards and pins.",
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
      await disconnectPinterestAccount();
      setNotice(
        "Disconnected Pinterest. Previously synced pins remain in your library.",
      );
      await loadStatus();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not disconnect your Pinterest account.",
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
    <section
      className="import-section"
      aria-labelledby="pinterest-oauth-heading"
    >
      <div className="import-section-header">
        <div>
          <h2 id="pinterest-oauth-heading" className="import-section-title">
            Pinterest Board &amp; Pin Sync
          </h2>
          <span className="import-section-hint">
            Connect directly with Pinterest OAuth 2.0 to import and auto-sync
            your boards and pins.
          </span>
        </div>
        <div className="import-format-badges">
          <Badge variant="outline" className="import-ext-badge">
            OAuth 2.0
          </Badge>
          {status?.sandbox && (
            <Badge variant="outline" className="import-ext-badge">
              Sandbox
            </Badge>
          )}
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
              label="Checking Pinterest connection…"
            />
            <span>Checking Pinterest connection status…</span>
          </div>
        ) : (
          <>
            <div className="x-import-overview">
              <h3>
                {status?.connected
                  ? status.pinterestUsername
                    ? `Connected as @${status.pinterestUsername}`
                    : "Pinterest account connected"
                  : "Sync boards and pins directly from Pinterest"}
              </h3>
              <p>
                {status?.connected
                  ? "Your Pinterest boards and pins are stored privately in Saves Central and refreshed automatically. You can also sync on demand or disconnect at any time."
                  : `Authorize read-only access (boards, pins, and profile) once to bring your Pinterest boards into Saves Central. Auto-syncs every ${status?.autoSyncIntervalDays ?? 14} days without manual exports.`}
              </p>
            </div>

            {status?.connected && (
              <div
                className="import-summary-grid"
                aria-label="Pinterest sync summary"
              >
                <div className="import-summary-stat">
                  <span className="import-summary-label">Saved pins</span>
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

            {status?.configured === false && (
              <p className="import-error" role="alert">
                Backend Pinterest OAuth is not configured yet. Set{" "}
                <code>PINTEREST_CLIENT_ID</code> and{" "}
                <code>PINTEREST_CLIENT_SECRET</code> on the backend server.
              </p>
            )}

            <div className="import-actions">
              {!status?.connected || needsReauth ? (
                <Button
                  type="button"
                  disabled={isBusy || status?.configured === false}
                  onClick={handleConnect}
                  className="import-primary-button"
                >
                  {busyAction === "connect"
                    ? "Redirecting to Pinterest…"
                    : needsReauth
                      ? "Reconnect Pinterest"
                      : "Connect Pinterest"}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    disabled={!status.canManualSync || isBusy}
                    onClick={handleSync}
                    className="import-primary-button"
                  >
                    {status.syncInProgress || busyAction === "sync"
                      ? "Syncing pins…"
                      : cooldownLabel
                        ? `Sync available in ${cooldownLabel}`
                        : "Sync now"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onOpenLibrary("pinterest")}
                    className="import-secondary-button"
                  >
                    Open Pinterest library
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
    </section>
  );
}
