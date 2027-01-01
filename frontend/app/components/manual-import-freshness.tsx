"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  assessManualImportFreshness,
  getManualImportStatus,
  type ManualImportPlatform,
  type ManualImportStatus,
} from "../lib/manual-import-status";

const FRESHNESS_TICK_MS = 5 * 60_000;

interface StatusSnapshot {
  status: ManualImportStatus;
  checkedAtMs: number;
}

function platformDisplayName(platform: ManualImportPlatform): string {
  switch (platform) {
    case "instagram":
      return "Instagram";
    case "youtube":
      return "YouTube";
    case "pinterest":
      return "Pinterest";
    case "tiktok":
      return "TikTok";
  }
}

function ClockIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className="import-freshness-icon"
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.75V8l2.25 1.5" />
    </svg>
  );
}

/**
 * Loads the latest completed manual import status for a platform and keeps a clean
 * client-side reference clock so relative labels stay accurate without calling `Date.now()`
 * during render.
 */
export function useManualImportStatus(
  platform: ManualImportPlatform,
  options?: { accountId?: string | null; enabled?: boolean; refreshKey?: number },
): StatusSnapshot | null {
  const enabled = options?.enabled ?? true;
  const refreshKey = options?.refreshKey ?? 0;
  const accountId = options?.accountId?.trim() || undefined;
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const controller = new AbortController();

    getManualImportStatus(platform, {
      accountId,
      bypassCache: refreshKey > 0,
      signal: refreshKey > 0 ? controller.signal : undefined,
    })
      .then((status) => {
        if (!cancelled) {
          setSnapshot({ status, checkedAtMs: Date.now() });
        }
      })
      .catch(() => {
        // Freshness cues are passive enhancements; stay silent if status cannot be fetched.
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [accountId, enabled, platform, refreshKey]);

  useEffect(() => {
    if (!enabled || !snapshot?.status.hasImport) return;
    const timer = window.setInterval(() => {
      setSnapshot((current) =>
        current ? { ...current, checkedAtMs: Date.now() } : current,
      );
    }, FRESHNESS_TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, snapshot?.status.hasImport]);

  return enabled ? snapshot : null;
}

interface ManualImportFreshnessProps {
  platform: ManualImportPlatform;
  /** Optional platform account UUID (`Main` by default when omitted). */
  accountId?: string | null;
  /**
   * Presentation style:
   * - `inline`: compact header cue for library views (`InstagramLibrary`, `AllSavesLibrary`)
   * - `strip`: calm one-line status strip for settings (`PlatformOrganizeSettings`)
   * - `card`: detailed last-import summary for `ImportWorkspace`
   */
  variant: "inline" | "strip" | "card";
  /** Optional platform prefix (e.g. `"Instagram"`) for cross-platform views like All saves. */
  platformPrefix?: string;
  /** When true, renders nothing while the import is still fresh (< 14 days). */
  onlyWhenAging?: boolean;
  /** Optional client navigation callback; defaults to a link to `/library?view=import`. */
  onReimport?: () => void;
  /** Increment to force a fresh fetch (e.g. after completing an upload in the same view). */
  refreshKey?: number;
}

/**
 * Passive freshness indicator for manually imported platforms (such as Instagram JSON exports).
 *
 * Shows how long ago the user last imported and gently escalates visual weight across two
 * stages (14+ days subtle cue, 30+ days warm amber cue) without sending notifications or
 * interrupting browsing.
 */
export function ManualImportFreshness({
  platform,
  accountId,
  variant,
  platformPrefix,
  onlyWhenAging = false,
  onReimport,
  refreshKey = 0,
}: ManualImportFreshnessProps) {
  const snapshot = useManualImportStatus(platform, { accountId, refreshKey });
  if (!snapshot || !snapshot.status.hasImport) {
    return null;
  }

  const assessment = assessManualImportFreshness(
    snapshot.status.lastImportedAt,
    snapshot.checkedAtMs,
  );
  if (!assessment) {
    return null;
  }

  if (onlyWhenAging && assessment.level === "fresh") {
    return null;
  }

  const importHref = accountId
    ? `/library?view=import&platform=${encodeURIComponent(platform)}&account_id=${encodeURIComponent(accountId)}`
    : `/library?view=import&platform=${encodeURIComponent(platform)}`;
  const platformName = platformDisplayName(platform);
  const countFormatter = new Intl.NumberFormat();

  const tooltipText =
    assessment.level === "stale"
      ? `Last imported ${assessment.exactDateLabel}. It’s been over a month — consider uploading a fresh ${platformName} export to include newer saves.`
      : assessment.level === "aging"
        ? `Last imported ${assessment.exactDateLabel}. It’s been over 2 weeks — re-import anytime to include newer saves.`
        : `Last imported ${assessment.exactDateLabel}.`;

  const renderReimportAction = (label: string, className: string) =>
    onReimport ? (
      <button type="button" onClick={onReimport} className={className}>
        {label}
      </button>
    ) : (
      <Link href={importHref} className={className}>
        {label}
      </Link>
    );

  if (variant === "inline") {
    const importedPhrase = platformPrefix
      ? `${platformPrefix} imported ${assessment.relativeAgeLabel}`
      : assessment.importedLabel;

    return (
      <span
        className={`import-freshness-inline is-${assessment.level}`}
        title={tooltipText}
      >
        {assessment.level === "fresh" ? (
          <ClockIcon />
        ) : (
          <span
            className={`import-freshness-dot is-${assessment.level}`}
            aria-hidden="true"
          />
        )}
        <time dateTime={snapshot.status.lastImportedAt ?? undefined}>
          {importedPhrase}
        </time>
        {assessment.level === "aging" && (
          <>
            <span className="import-freshness-sep" aria-hidden="true">
              ·
            </span>
            {renderReimportAction("Re-import", "import-freshness-link")}
          </>
        )}
        {assessment.level === "stale" && (
          <>
            <span className="import-freshness-sep" aria-hidden="true">
              ·
            </span>
            <span className="import-freshness-hint">Been a while —</span>
            {renderReimportAction("Re-import", "import-freshness-link")}
          </>
        )}
      </span>
    );
  }

  if (variant === "strip") {
    const stripNote =
      assessment.level === "stale"
        ? "It’s been a while — consider uploading a fresh export for newer saves."
        : assessment.level === "aging"
          ? "Re-import anytime to pull in newer saves."
          : null;

    return (
      <div
        className={`import-freshness-strip is-${assessment.level}`}
        title={tooltipText}
      >
        <div className="import-freshness-strip-copy">
          {assessment.level === "fresh" ? (
            <ClockIcon />
          ) : (
            <span
              className={`import-freshness-dot is-${assessment.level}`}
              aria-hidden="true"
            />
          )}
          <span className="import-freshness-strip-text">
            <strong>
              Last {platformName} import:{" "}
              <time dateTime={snapshot.status.lastImportedAt ?? undefined}>
                {assessment.relativeAgeLabel}
              </time>
            </strong>
            <span className="import-freshness-strip-date">
              {" "}
              ({assessment.shortDateLabel})
            </span>
            {stripNote ? (
              <span className="import-freshness-strip-note"> — {stripNote}</span>
            ) : null}
          </span>
        </div>
        {renderReimportAction(
          assessment.level === "stale" ? "Re-import export" : "Re-import",
          `import-freshness-strip-action is-${assessment.level}`,
        )}
      </div>
    );
  }

  // `variant === "card"` for ImportWorkspace
  const itemCount =
    snapshot.status.importedItems ?? snapshot.status.totalSavedItems;
  const collectionCount = snapshot.status.importedCollections;
  const badgeLabel =
    assessment.level === "stale"
      ? "Been a while"
      : assessment.level === "aging"
        ? "2+ weeks ago"
        : "Up to date";

  const cardHelper =
    assessment.level === "stale"
      ? `It’s been over a month since your last ${platformName} import. Upload a fresh export below to bring in recent saves — your custom collections stay intact.`
      : assessment.level === "aging"
        ? `It’s been a couple of weeks since your last export. Upload a fresh ${platformName} export below whenever you want to add new saves — your custom collections stay intact.`
        : null;

  return (
    <div
      className={`manual-import-status-card is-${assessment.level}`}
      title={tooltipText}
    >
      <div className="manual-import-status-head">
        <div className="manual-import-status-copy">
          <div className="manual-import-status-title-row">
            {assessment.level === "fresh" ? (
              <ClockIcon />
            ) : (
              <span
                className={`import-freshness-dot is-${assessment.level}`}
                aria-hidden="true"
              />
            )}
            <span className="manual-import-status-title">
              Last imported{" "}
              <time dateTime={snapshot.status.lastImportedAt ?? undefined}>
                {assessment.relativeAgeLabel}
              </time>
            </span>
          </div>
          <p className="manual-import-status-meta">
            <span>{assessment.exactDateLabel}</span>
            {itemCount > 0 ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>
                  {countFormatter.format(itemCount)}{" "}
                  {itemCount === 1 ? "post" : "posts"}
                </span>
              </>
            ) : null}
            {collectionCount !== null && collectionCount > 0 ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>
                  {countFormatter.format(collectionCount)}{" "}
                  {collectionCount === 1 ? "collection" : "collections"}
                </span>
              </>
            ) : null}
          </p>
        </div>

        <Badge
          variant={assessment.level === "fresh" ? "secondary" : "outline"}
          className={
            assessment.level === "stale"
              ? "import-warning-badge"
              : assessment.level === "aging"
                ? "import-aging-badge"
                : "import-ready-badge"
          }
        >
          {badgeLabel}
        </Badge>
      </div>

      {cardHelper ? (
        <p className="manual-import-status-note">{cardHelper}</p>
      ) : null}
    </div>
  );
}
