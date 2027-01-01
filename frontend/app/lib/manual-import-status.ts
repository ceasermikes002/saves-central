import { cacheRequest, isRecord, requestJson } from "./saved-library-api";

export type ManualImportPlatform =
  | "instagram"
  | "youtube"
  | "pinterest"
  | "tiktok";

export interface ManualImportStatus {
  platform: ManualImportPlatform;
  hasImport: boolean;
  lastBatchId: string | null;
  lastImportedAt: string | null;
  importedItems: number | null;
  importedCollections: number | null;
  totalSavedItems: number;
}

export type ImportFreshnessLevel = "fresh" | "aging" | "stale";

export interface ImportFreshnessAssessment {
  level: ImportFreshnessLevel;
  elapsedDays: number;
  relativeAgeLabel: string;
  importedLabel: string;
  exactDateLabel: string;
  shortDateLabel: string;
}

/** Stage 1 threshold: show a subtle freshness cue after 14 days without re-importing. */
export const MANUAL_IMPORT_AGING_DAYS = 14;

/** Stage 2 threshold: show a stronger warm amber cue suggesting re-import after 30 days. */
export const MANUAL_IMPORT_STALE_DAYS = 30;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parseManualImportPlatform(value: unknown): ManualImportPlatform {
  if (
    value === "instagram" ||
    value === "youtube" ||
    value === "pinterest" ||
    value === "tiktok"
  ) {
    return value;
  }
  throw new Error("The import status response had an unexpected platform.");
}

function parseManualImportStatus(value: unknown): ManualImportStatus {
  if (!isRecord(value)) {
    throw new Error("Invalid manual import status response.");
  }
  return {
    platform: parseManualImportPlatform(value.platform),
    hasImport: Boolean(value.has_import),
    lastBatchId: nullableString(value.last_batch_id),
    lastImportedAt: nullableString(value.last_imported_at),
    importedItems: nullableInteger(value.imported_items),
    importedCollections: nullableInteger(value.imported_collections),
    totalSavedItems:
      typeof value.total_saved_items === "number" &&
      Number.isFinite(value.total_saved_items)
        ? value.total_saved_items
        : 0,
  };
}

/**
 * Fetches the latest completed manual upload status for a manual-import platform.
 * Results are cached per page session and cleared automatically after a new import completes.
 */
export async function getManualImportStatus(
  platform: ManualImportPlatform,
  options?: {
    accountId?: string | null;
    bypassCache?: boolean;
    signal?: AbortSignal;
  },
): Promise<ManualImportStatus> {
  const params = new URLSearchParams({ platform });
  if (options?.accountId) {
    params.set("account_id", options.accountId);
  }
  const path = `/api/v1/imports/status?${params.toString()}`;
  const load = async (signal?: AbortSignal) =>
    parseManualImportStatus(await requestJson(path, signal));

  if (options?.bypassCache) {
    return load(options.signal);
  }
  // Omit the caller's abort signal from the shared cached promise so one unmounting
  // component does not cancel a request shared with another view.
  return cacheRequest(
    `manual-import-status:${platform}:${options?.accountId ?? "main"}`,
    () => load(),
  );
}

/**
 * Formats how long ago a manual export was imported in plain, human-friendly phrasing.
 */
export function formatRelativeImportAge(diffMs: number): string {
  const clampedMs = Math.max(0, diffMs);
  if (clampedMs < MS_PER_MINUTE) {
    return "just now";
  }
  if (clampedMs < MS_PER_HOUR) {
    const minutes = Math.floor(clampedMs / MS_PER_MINUTE);
    return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  }
  if (clampedMs < MS_PER_DAY) {
    const hours = Math.floor(clampedMs / MS_PER_HOUR);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }

  const days = Math.floor(clampedMs / MS_PER_DAY);
  if (days === 1) {
    return "yesterday";
  }
  if (days < MANUAL_IMPORT_AGING_DAYS) {
    return `${days} days ago`;
  }
  if (days < MANUAL_IMPORT_STALE_DAYS) {
    const weeks = Math.floor(days / 7);
    return `${weeks} weeks ago`;
  }
  if (days < 365) {
    const months = Math.min(11, Math.max(1, Math.floor(days / 30)));
    return months === 1 ? "1 month ago" : `${months} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

/**
 * Evaluates a manual import timestamp into a two-stage passive freshness state:
 * - `fresh`: < 14 days (quiet metadata only)
 * - `aging`: 14–29 days (subtle cue with a gentle re-import link)
 * - `stale`: 30+ days (warm amber cue noting it has been a while)
 */
export function assessManualImportFreshness(
  lastImportedAt: string | null,
  nowMs: number = Date.now(),
): ImportFreshnessAssessment | null {
  if (!lastImportedAt) return null;
  const parsed = new Date(lastImportedAt);
  const importedMs = parsed.getTime();
  if (Number.isNaN(importedMs)) return null;

  const diffMs = Math.max(0, nowMs - importedMs);
  const elapsedDays = Math.floor(diffMs / MS_PER_DAY);
  const level: ImportFreshnessLevel =
    elapsedDays >= MANUAL_IMPORT_STALE_DAYS
      ? "stale"
      : elapsedDays >= MANUAL_IMPORT_AGING_DAYS
        ? "aging"
        : "fresh";

  const relativeAgeLabel = formatRelativeImportAge(diffMs);
  const exactDateLabel = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
  const shortDateLabel = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
  }).format(parsed);

  return {
    level,
    elapsedDays,
    relativeAgeLabel,
    importedLabel: `Imported ${relativeAgeLabel}`,
    exactDateLabel,
    shortDateLabel,
  };
}
