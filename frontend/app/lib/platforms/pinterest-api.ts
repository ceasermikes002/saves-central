import { buildLoginRedirectPath } from "../auth-redirect";
import {
  parseLibraryCollectionSummary,
  parseMembershipSource,
} from "../collections-api";
import {
  ApiRequestError,
  cacheRequest,
  clearApiResponseCache,
  isRecord,
  requestJson,
} from "../saved-library-api";
import type {
  LibraryCollection,
  LibraryItemBase,
  LibraryPage,
  ListItemsOptions,
  PlatformLibraryApi,
} from "../saved-library-types";

export const PINTEREST_MAX_IMPORT_BYTES = 50 * 1024 * 1024;
export const PINTEREST_MAX_IMPORT_FILES = 64;

/**
 * Controls whether the Pinterest OAuth connect/sync UI is shown on the frontend.
 * Hidden by default while awaiting Pinterest Standard + Pinner Data Access approval;
 * set `NEXT_PUBLIC_ENABLE_PINTEREST_OAUTH=true` to re-enable without code changes.
 */
export const PINTEREST_OAUTH_UI_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_PINTEREST_OAUTH === "true";

export interface PinterestMediaItem {
  type: "photo" | "video";
  url: string;
  originalUrl: string | null;
  altText: string | null;
}

export interface PinterestSavedPin extends LibraryItemBase {
  id: string;
  external_id: string | null;
  url: string;
  canonical_url: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  owner_name: string | null;
  owner_username: string | null;
  owner_url: string | null;
  saved_at: string | null;
  board_name: string | null;
  canonical_link: string | null;
  is_video: boolean;
  is_private: boolean;
  alive: boolean;
  media: PinterestMediaItem[];
}

export interface PinterestImportDiscrepancy {
  file: string;
  reason: string;
}

export interface PinterestImportBatch {
  id: string;
  status: string;
  totalItems: number;
  totalCollections: number;
  importedItems: number;
  importedCollections: number;
  discrepancies: PinterestImportDiscrepancy[];
  completedAt: string | null;
}

export interface PinterestImportProgress {
  phase: "uploading" | "processing";
  percent: number;
}

export interface PinterestConnectionStatus {
  configured: boolean;
  sandbox: boolean;
  connected: boolean;
  status: string | null;
  pinterestUserId: string | null;
  pinterestUsername: string | null;
  pinterestDisplayName: string | null;
  lastSyncedAt: string | null;
  nextScheduledSyncAt: string | null;
  lastManualSyncAt: string | null;
  nextManualSyncAt: string | null;
  canManualSync: boolean;
  syncInProgress: boolean;
  lastSyncError: string | null;
  totalSavedItems: number;
  autoSyncIntervalDays: number;
  manualSyncCooldownHours: number;
}

export interface PinterestSyncResult {
  batchId: string;
  status: string;
  fetchedItems: number;
  importedCollections: number;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The Pinterest response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseMediaFromRaw(rawData: unknown): PinterestMediaItem[] {
  if (!isRecord(rawData) || !Array.isArray(rawData.media)) {
    return [];
  }
  const results: PinterestMediaItem[] = [];
  for (const entry of rawData.media) {
    if (!isRecord(entry)) continue;
    const url =
      nullableString(entry.url) ?? nullableString(entry.preview_image_url);
    if (!url) continue;
    results.push({
      type: entry.type === "video" ? "video" : "photo",
      url,
      originalUrl: nullableString(entry.original_url),
      altText: nullableString(entry.alt_text),
    });
  }
  return results;
}

function parsePin(value: unknown): PinterestSavedPin {
  if (!isRecord(value)) {
    throw new Error("The Pinterest saved-pin response was invalid.");
  }
  const hashtags =
    Array.isArray(value.hashtags) &&
    value.hashtags.every((tag) => typeof tag === "string")
      ? value.hashtags
      : [];
  const url = requiredString(value.url, "pin URL");
  const raw = isRecord(value.raw_data) ? value.raw_data : null;

  return {
    id: requiredString(value.id, "pin ID"),
    external_id: nullableString(value.external_id),
    url,
    canonical_url: nullableString(value.canonical_url) ?? url,
    caption: nullableString(value.caption),
    title: nullableString(value.title),
    hashtags,
    owner_name: nullableString(value.owner_name),
    owner_username: nullableString(value.owner_username),
    owner_url: nullableString(value.owner_url),
    saved_at: nullableString(value.saved_at),
    membership_source: parseMembershipSource(value.membership_source),
    board_name: raw ? nullableString(raw.board_name) : null,
    canonical_link: raw ? nullableString(raw.canonical_link) : null,
    is_video: raw ? raw.is_video === true : false,
    is_private: raw ? raw.is_private === true : false,
    alive: raw && typeof raw.alive === "boolean" ? raw.alive : true,
    media: parseMediaFromRaw(value.raw_data),
  };
}

function parseItemsPage(value: unknown): LibraryPage<PinterestSavedPin> {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    !isRecord(value.pagination)
  ) {
    throw new Error("The Pinterest saved-pin page response was invalid.");
  }

  const {
    page,
    total_pages: totalPages,
    total_items: totalItems,
  } = value.pagination;
  if (
    typeof page !== "number" ||
    typeof totalPages !== "number" ||
    !Number.isInteger(page) ||
    !Number.isInteger(totalPages)
  ) {
    throw new Error("The Pinterest pagination metadata was invalid.");
  }

  const items = value.items.map(parsePin);
  return {
    items,
    page,
    totalPages,
    totalItems:
      typeof totalItems === "number" && Number.isInteger(totalItems)
        ? totalItems
        : items.length,
  };
}

function parseDiscrepancy(value: unknown): PinterestImportDiscrepancy | null {
  if (!isRecord(value)) return null;
  if (typeof value.reason !== "string") return null;
  return {
    file: typeof value.file === "string" ? value.file : "pins export",
    reason: value.reason,
  };
}

function parseImportBatch(value: unknown): PinterestImportBatch {
  if (!isRecord(value)) {
    throw new Error("The Pinterest import response was invalid.");
  }

  const discrepancies = Array.isArray(value.discrepancies)
    ? value.discrepancies
        .map(parseDiscrepancy)
        .filter((item): item is PinterestImportDiscrepancy => item !== null)
    : [];

  return {
    id: requiredString(value.id, "import batch ID"),
    status: requiredString(value.status, "import status"),
    totalItems: typeof value.total_items === "number" ? value.total_items : 0,
    totalCollections:
      typeof value.total_collections === "number" ? value.total_collections : 0,
    importedItems:
      typeof value.imported_items === "number" ? value.imported_items : 0,
    importedCollections:
      typeof value.imported_collections === "number"
        ? value.imported_collections
        : 0,
    discrepancies,
    completedAt: nullableString(value.completed_at),
  };
}

function parseErrorMessage(responseText: string, status: number): string {
  if (status === 413) {
    return "Your combined upload exceeds the 50 MB limit.";
  }
  if (responseText) {
    try {
      const parsed: unknown = JSON.parse(responseText);
      if (
        isRecord(parsed) &&
        typeof parsed.error === "string" &&
        parsed.error.trim()
      ) {
        return parsed.error;
      }
    } catch {
      // Fall through to status-based message when response body is not JSON.
    }
  }
  if (status === 502 || status === 503) {
    return "Could not reach the backend server. Make sure it is running and try again.";
  }
  return `Import failed (${status}).`;
}

/**
 * Uploads one or more Pinterest Subject Access Request HTML files (`0001.html`, `0002.html`, …),
 * reports upload/processing progress, and clears the client library cache.
 */
export function importPinterestExport({
  files,
  onProgress,
  signal,
}: {
  files: File[];
  onProgress?: (progress: PinterestImportProgress) => void;
  signal?: AbortSignal;
}): Promise<PinterestImportBatch> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Import cancelled.", "AbortError"));
      return;
    }

    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file, file.name);
    }

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/imports/pinterest");
    xhr.setRequestHeader("Accept", "application/json");

    const onAbort = () => {
      xhr.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      const ratio = Math.min(1, event.loaded / event.total);
      onProgress?.({
        phase: "uploading",
        percent: Math.max(8, Math.round(ratio * 55)),
      });
    };

    xhr.upload.onload = () => {
      onProgress?.({
        phase: "processing",
        percent: 72,
      });
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed: unknown = JSON.parse(xhr.responseText);
          const batch = parseImportBatch(parsed);
          clearApiResponseCache();
          onProgress?.({ phase: "processing", percent: 100 });
          resolve(batch);
        } catch (error) {
          reject(
            error instanceof Error
              ? error
              : new Error("Could not read the Pinterest import result."),
          );
        }
        return;
      }

      if (xhr.status === 401 && typeof window !== "undefined") {
        clearApiResponseCache();
        window.location.assign(
          buildLoginRedirectPath(window.location.pathname, window.location.search),
        );
        reject(new ApiRequestError("Your session has expired.", 401));
        return;
      }

      reject(
        new ApiRequestError(
          parseErrorMessage(xhr.responseText, xhr.status),
          xhr.status,
        ),
      );
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new Error(
          "Network error while uploading your Pinterest export. Check your connection and try again.",
        ),
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Import cancelled.", "AbortError"));
    };

    onProgress?.({ phase: "uploading", percent: 8 });
    xhr.send(formData);
  });
}

export async function getPinterestConnectionStatus(
  signal?: AbortSignal,
): Promise<PinterestConnectionStatus> {
  const data = await requestJson("/api/v1/integrations/pinterest/status", signal);
  if (!isRecord(data)) {
    throw new Error("The Pinterest connection status response was invalid.");
  }

  return {
    configured: Boolean(data.configured),
    sandbox: Boolean(data.sandbox),
    connected: Boolean(data.connected),
    status: nullableString(data.status),
    pinterestUserId: nullableString(data.pinterest_user_id),
    pinterestUsername: nullableString(data.pinterest_username),
    pinterestDisplayName: nullableString(data.pinterest_display_name),
    lastSyncedAt: nullableString(data.last_synced_at),
    nextScheduledSyncAt: nullableString(data.next_scheduled_sync_at),
    lastManualSyncAt: nullableString(data.last_manual_sync_at),
    nextManualSyncAt: nullableString(data.next_manual_sync_at),
    canManualSync: Boolean(data.manual_sync_available),
    syncInProgress: Boolean(data.sync_in_progress),
    lastSyncError: nullableString(data.last_sync_error),
    totalSavedItems:
      typeof data.saved_item_count === "number" ? data.saved_item_count : 0,
    autoSyncIntervalDays:
      typeof data.auto_sync_interval_days === "number"
        ? data.auto_sync_interval_days
        : 14,
    manualSyncCooldownHours:
      typeof data.manual_sync_cooldown_hours === "number"
        ? data.manual_sync_cooldown_hours
        : 1,
  };
}

export async function startPinterestConnect(): Promise<string> {
  const response = await fetch("/api/v1/integrations/pinterest/connect", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ client: "web" }),
    cache: "no-store",
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Fall through to status error below.
  }

  if (!response.ok) {
    const message =
      isRecord(data) && typeof data.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Could not start Pinterest authorization (${response.status}).`;
    throw new ApiRequestError(message, response.status);
  }

  if (!isRecord(data) || typeof data.authorize_url !== "string") {
    throw new Error("Pinterest authorization URL was missing from the response.");
  }

  return data.authorize_url;
}

export async function syncPinterestPins(): Promise<PinterestSyncResult> {
  const response = await fetch("/api/v1/integrations/pinterest/sync", {
    method: "POST",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Fall through to status error below.
  }

  if (!response.ok) {
    const message =
      isRecord(data) && typeof data.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Could not sync Pinterest pins (${response.status}).`;
    throw new ApiRequestError(message, response.status);
  }

  clearApiResponseCache();

  if (!isRecord(data)) {
    throw new Error("The Pinterest sync response was invalid.");
  }

  return {
    batchId: requiredString(data.batch_id, "sync batch ID"),
    status: requiredString(data.status, "sync status"),
    fetchedItems:
      typeof data.fetched_items === "number" ? data.fetched_items : 0,
    importedCollections:
      typeof data.imported_collections === "number"
        ? data.imported_collections
        : 0,
  };
}

export async function disconnectPinterestAccount(): Promise<void> {
  const response = await fetch("/api/v1/integrations/pinterest/disconnect", {
    method: "DELETE",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  if (!response.ok) {
    let message = `Could not disconnect Pinterest (${response.status}).`;
    try {
      const data: unknown = await response.json();
      if (isRecord(data) && typeof data.error === "string" && data.error.trim()) {
        message = data.error.trim();
      }
    } catch {
      // Ignore non-JSON body.
    }
    throw new ApiRequestError(message, response.status);
  }

  clearApiResponseCache();
}

export const pinterestLibraryApi: PlatformLibraryApi<PinterestSavedPin> = {
  platform: "pinterest",

  async listCollections(signal) {
    const load = async () => {
      const data = await requestJson(
        "/api/v1/collections?platform=pinterest",
        signal,
      );
      if (!Array.isArray(data)) {
        throw new Error("The Pinterest boards response was invalid.");
      }
      return data.map((entry) =>
        parseLibraryCollectionSummary(entry, "Pinterest"),
      ) as LibraryCollection[];
    };
    return signal ? load() : cacheRequest("pinterest:collections", load);
  },

  async listItems(
    collectionId,
    page,
    perPage,
    signal,
    options?: ListItemsOptions,
  ) {
    const query = new URLSearchParams({
      platform: "pinterest",
      page: String(page),
      per_page: String(perPage),
    });
    if (options?.source) {
      query.set("source", options.source);
    }
    const trimmedSearch = options?.query?.trim();
    if (trimmedSearch) {
      query.set("q", trimmedSearch);
    }
    const path = `/api/v1/collections/${encodeURIComponent(collectionId)}/items?${query}`;

    const load = async () => {
      try {
        return parseItemsPage(await requestJson(path, signal));
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) {
          throw new Error("This Pinterest board could not be found.");
        }
        if (error instanceof ApiRequestError) {
          throw new Error(`Could not load Pinterest pins (${error.status}).`);
        }
        throw error;
      }
    };
    const cacheKey = `pinterest:collection:${collectionId}:page:${page}:per-page:${perPage}:source:${options?.source ?? "all"}:q:${trimmedSearch ?? ""}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
