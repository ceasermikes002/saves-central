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
  parseApiErrorDetails,
  requestJson,
  type ApiErrorDetails,
} from "../saved-library-api";
import type {
  LibraryCollection,
  LibraryItemBase,
  LibraryPage,
  ListItemsOptions,
  PlatformLibraryApi,
} from "../saved-library-types";

export const YOUTUBE_MAX_IMPORT_BYTES = 50 * 1024 * 1024;
export const YOUTUBE_MAX_IMPORT_FILES = 200;

export interface YouTubeSavedVideo extends LibraryItemBase {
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
  thumbnail_url: string | null;
}

export interface YouTubeImportDiscrepancy {
  collection: string;
  url: string;
  reason: string;
}

export interface YouTubeImportBatch {
  id: string;
  status: string;
  totalItems: number;
  totalCollections: number;
  importedItems: number;
  importedCollections: number;
  discrepancies: YouTubeImportDiscrepancy[];
  completedAt: string | null;
}

export interface YouTubeImportProgress {
  phase: "uploading" | "processing";
  percent: number;
}

export interface YouTubeSyncedPlaylist {
  id: string;
  playlistId: string;
  playlistTitle: string;
  playlistUrl: string;
  channelTitle: string | null;
  privacyStatus: string | null;
  thumbnailUrl: string | null;
  collectionId: string | null;
  status: "active" | "error";
  itemCount: number;
  lastSyncedAt: string | null;
  nextScheduledSyncAt: string | null;
  syncInProgress: boolean;
  lastSyncError: string | null;
  canManualSync: boolean;
  nextManualSyncAt: string | null;
}

export interface YouTubeSyncStatus {
  configured: boolean;
  connected: boolean;
  status: "disconnected" | "connected" | "error";
  playlistCount: number;
  playlists: YouTubeSyncedPlaylist[];
  lastSyncedAt: string | null;
  nextScheduledSyncAt: string | null;
  syncInProgress: boolean;
  lastSyncError: string | null;
  canManualSync: boolean;
  nextManualSyncAt: string | null;
  autoSyncIntervalDays: number;
  manualSyncCooldownHours: number;
  totalSavedItems: number;
}

export interface YouTubePlaylistSyncResult {
  batchId: string;
  playlist: YouTubeSyncedPlaylist;
  fetchedItems: number;
  newItems: number;
  status: string;
}

export interface YouTubeSyncAllResult {
  syncedPlaylists: number;
  fetchedItems: number;
  newItems: number;
  status: string;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The YouTube response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parsePlaylistStatus(value: unknown): "active" | "error" {
  if (value === "active" || value === "error") {
    return value;
  }
  throw new Error("The YouTube playlist response has an invalid status.");
}

function parseSyncOverallStatus(
  value: unknown,
): "disconnected" | "connected" | "error" {
  if (value === "active") {
    return "connected";
  }
  if (value === "disconnected" || value === "connected" || value === "error") {
    return value;
  }
  throw new Error("The YouTube sync status response has an invalid status.");
}

function parseSyncedPlaylist(value: unknown): YouTubeSyncedPlaylist {
  if (!isRecord(value)) {
    throw new Error("Invalid YouTube synced playlist response.");
  }
  return {
    id: requiredString(value.id, "playlist record ID"),
    playlistId: requiredString(value.playlist_id, "YouTube playlist ID"),
    playlistTitle: requiredString(value.playlist_title, "playlist title"),
    playlistUrl: requiredString(value.playlist_url, "playlist URL"),
    channelTitle: nullableString(value.channel_title),
    privacyStatus: nullableString(value.privacy_status),
    thumbnailUrl: nullableString(value.thumbnail_url),
    collectionId: nullableString(value.collection_id),
    status: parsePlaylistStatus(value.status),
    itemCount: finiteNumber(value.item_count, 0),
    lastSyncedAt: nullableString(value.last_synced_at),
    nextScheduledSyncAt: nullableString(value.next_scheduled_sync_at),
    syncInProgress: Boolean(value.sync_in_progress),
    lastSyncError: nullableString(value.last_sync_error),
    canManualSync: Boolean(value.can_manual_sync),
    nextManualSyncAt: nullableString(value.next_manual_sync_at),
  };
}

function parseSyncStatus(value: unknown): YouTubeSyncStatus {
  if (!isRecord(value)) {
    throw new Error("Invalid YouTube sync status response.");
  }
  if (value.playlists !== undefined && !Array.isArray(value.playlists)) {
    throw new Error("Invalid YouTube synced playlists list.");
  }
  const playlists = Array.isArray(value.playlists)
    ? value.playlists.map(parseSyncedPlaylist)
    : [];

  return {
    configured: Boolean(value.configured),
    connected: Boolean(value.connected),
    status: parseSyncOverallStatus(value.status),
    playlistCount: finiteNumber(value.playlist_count, playlists.length),
    playlists,
    lastSyncedAt: nullableString(value.last_synced_at),
    nextScheduledSyncAt: nullableString(value.next_scheduled_sync_at),
    syncInProgress: Boolean(value.sync_in_progress),
    lastSyncError: nullableString(value.last_sync_error),
    canManualSync: Boolean(value.can_manual_sync),
    nextManualSyncAt: nullableString(value.next_manual_sync_at),
    autoSyncIntervalDays: finiteNumber(value.auto_sync_interval_days, 7),
    manualSyncCooldownHours: finiteNumber(value.manual_sync_cooldown_hours, 1),
    totalSavedItems: finiteNumber(value.total_saved_items, 0),
  };
}

function parsePlaylistSyncResult(value: unknown): YouTubePlaylistSyncResult {
  if (!isRecord(value)) {
    throw new Error("Invalid YouTube playlist sync response.");
  }
  return {
    batchId: requiredString(value.batch_id, "batch ID"),
    playlist: parseSyncedPlaylist(value.playlist),
    fetchedItems: finiteNumber(value.fetched_items, 0),
    newItems: finiteNumber(value.new_items, 0),
    status: requiredString(value.status, "sync status"),
  };
}

function parseSyncAllResult(value: unknown): YouTubeSyncAllResult {
  if (!isRecord(value)) {
    throw new Error("Invalid YouTube sync response.");
  }
  return {
    syncedPlaylists: finiteNumber(value.synced_playlists, 0),
    fetchedItems: finiteNumber(value.fetched_items, 0),
    newItems: finiteNumber(value.new_items, 0),
    status: requiredString(value.status, "sync status"),
  };
}

const ISO_TIMESTAMP_PATTERN =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

/** Replaces raw ISO-8601/RFC3339 timestamps in backend error strings with localized readable times. */
function formatEmbeddedTimestamps(message: string): string {
  return message.replace(ISO_TIMESTAMP_PATTERN, (raw) => {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    const now = new Date();
    const isSameDay =
      parsed.getFullYear() === now.getFullYear() &&
      parsed.getMonth() === now.getMonth() &&
      parsed.getDate() === now.getDate();
    return new Intl.DateTimeFormat(
      undefined,
      isSameDay
        ? { timeStyle: "short" }
        : { dateStyle: "medium", timeStyle: "short" },
    ).format(parsed);
  });
}

async function readIntegrationError(
  response: Response,
  fallback: string,
): Promise<{ message: string; details: ApiErrorDetails }> {
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed)) {
      const message =
        typeof parsed.error === "string" && parsed.error.trim()
          ? formatEmbeddedTimestamps(parsed.error.trim())
          : fallback;
      return { message, details: parseApiErrorDetails(parsed) };
    }
  } catch {
    // Ignore non-JSON error payloads and fall back to status-based message.
  }
  return { message: fallback, details: {} };
}

async function sendYouTubeIntegrationRequest(
  url: string,
  init: {
    method: "GET" | "POST" | "DELETE";
    body?: unknown;
    signal?: AbortSignal;
  },
  fallbackError: string,
): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let serializedBody: string | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(init.body);
  }

  const response = await fetch(url, {
    method: init.method,
    headers,
    body: serializedBody,
    cache: "no-store",
    signal: init.signal,
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  if (!response.ok) {
    const { message, details } = await readIntegrationError(
      response,
      `${fallbackError} (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }

  return response;
}

/** Extracts a YouTube video ID from `external_id` or a standard watch/short URL. */
export function extractYouTubeVideoId(
  externalId: string | null | undefined,
  url: string,
): string | null {
  if (externalId && /^[A-Za-z0-9_-]{6,32}$/.test(externalId.trim())) {
    return externalId.trim();
  }
  try {
    const parsed = new URL(url);
    const vParam = parsed.searchParams.get("v");
    if (vParam && /^[A-Za-z0-9_-]{6,32}$/.test(vParam)) {
      return vParam;
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parsed.hostname === "youtu.be" && parts[0]) {
      return parts[0];
    }
    if ((parts[0] === "embed" || parts[0] === "shorts") && parts[1]) {
      return parts[1];
    }
  } catch {
    // Ignore unparseable URLs.
  }
  return null;
}

function parseThumbnailFromRaw(rawData: unknown, videoId: string | null): string | null {
  if (isRecord(rawData) && Array.isArray(rawData.media)) {
    for (const entry of rawData.media) {
      if (!isRecord(entry)) continue;
      const preview = nullableString(entry.preview_image_url) ?? nullableString(entry.url);
      if (preview) return preview;
    }
  }
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null;
}

function parseVideo(value: unknown): YouTubeSavedVideo {
  if (!isRecord(value)) {
    throw new Error("The YouTube saved-video response was invalid.");
  }
  const hashtags =
    Array.isArray(value.hashtags) &&
    value.hashtags.every((tag) => typeof tag === "string")
      ? value.hashtags
      : [];
  const url = requiredString(value.url, "video URL");
  const externalId = nullableString(value.external_id);
  const videoId = extractYouTubeVideoId(externalId, url);

  return {
    id: requiredString(value.id, "video ID"),
    external_id: videoId ?? externalId,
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
    thumbnail_url: parseThumbnailFromRaw(value.raw_data, videoId),
  };
}

function parseItemsPage(value: unknown): LibraryPage<YouTubeSavedVideo> {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    !isRecord(value.pagination)
  ) {
    throw new Error("The YouTube saved-video page response was invalid.");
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
    throw new Error("The YouTube pagination metadata was invalid.");
  }

  const items = value.items.map(parseVideo);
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

function parseDiscrepancy(value: unknown): YouTubeImportDiscrepancy | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.collection !== "string" ||
    typeof value.url !== "string" ||
    typeof value.reason !== "string"
  ) {
    return null;
  }
  return {
    collection: value.collection,
    url: value.url,
    reason: value.reason,
  };
}

function parseImportBatch(value: unknown): YouTubeImportBatch {
  if (!isRecord(value)) {
    throw new Error("The YouTube import response was invalid.");
  }

  const discrepancies = Array.isArray(value.discrepancies)
    ? value.discrepancies
        .map(parseDiscrepancy)
        .filter((item): item is YouTubeImportDiscrepancy => item !== null)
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
 * Uploads one or more Google Takeout YouTube playlist CSV files (`playlists.csv` and/or
 * `*-videos.csv`), reports upload/processing progress, and clears the client library cache.
 */
export function importYouTubeExport({
  files,
  accountId,
  onProgress,
  signal,
}: {
  files: File[];
  accountId?: string | null;
  onProgress?: (progress: YouTubeImportProgress) => void;
  signal?: AbortSignal;
}): Promise<YouTubeImportBatch> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Import cancelled.", "AbortError"));
      return;
    }

    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file, file.name);
    }

    const suffix = accountId
      ? `?account_id=${encodeURIComponent(accountId)}`
      : "";
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/v1/imports/youtube${suffix}`);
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
        percent: Math.max(8, Math.round(ratio * 45)),
      });
    };

    xhr.upload.onload = () => {
      onProgress?.({
        phase: "processing",
        percent: 62,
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
              : new Error("Could not read the YouTube import result."),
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
          "Network error while uploading your YouTube export. Check your connection and try again.",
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

/** Fetches the current YouTube playlist sync status and tracked playlists. */
export async function getYouTubeSyncStatus(
  signal?: AbortSignal,
  accountId?: string | null,
): Promise<YouTubeSyncStatus> {
  const suffix = accountId
    ? `?account_id=${encodeURIComponent(accountId)}`
    : "";
  const response = await sendYouTubeIntegrationRequest(
    `/api/v1/integrations/youtube/status${suffix}`,
    { method: "GET", signal },
    "Could not load YouTube sync status",
  );
  const data: unknown = await response.json();
  return parseSyncStatus(data);
}

/** Connects a public or unlisted YouTube playlist URL, runs an initial sync, and clears the client cache. */
export async function addYouTubeSyncedPlaylist(
  playlistUrl: string,
  accountId?: string | null,
): Promise<YouTubePlaylistSyncResult> {
  const body: { playlist_url: string; account_id?: string } = {
    playlist_url: playlistUrl,
  };
  if (accountId) {
    body.account_id = accountId;
  }
  const response = await sendYouTubeIntegrationRequest(
    "/api/v1/integrations/youtube/playlists",
    { method: "POST", body },
    "Could not add YouTube playlist",
  );
  const data: unknown = await response.json();
  clearApiResponseCache();
  return parsePlaylistSyncResult(data);
}

/** Triggers a manual sync for a single tracked YouTube playlist and clears the client cache. */
export async function syncYouTubePlaylist(
  id: string,
): Promise<YouTubePlaylistSyncResult> {
  const response = await sendYouTubeIntegrationRequest(
    `/api/v1/integrations/youtube/playlists/${encodeURIComponent(id)}/sync`,
    { method: "POST" },
    "Could not sync YouTube playlist",
  );
  const data: unknown = await response.json();
  clearApiResponseCache();
  return parsePlaylistSyncResult(data);
}

/** Triggers a manual sync across all tracked YouTube playlists and clears the client cache. */
export async function syncAllYouTubePlaylists(
  accountId?: string | null,
): Promise<YouTubeSyncAllResult> {
  const suffix = accountId
    ? `?account_id=${encodeURIComponent(accountId)}`
    : "";
  const response = await sendYouTubeIntegrationRequest(
    `/api/v1/integrations/youtube/sync${suffix}`,
    { method: "POST" },
    "Could not sync YouTube playlists",
  );
  const data: unknown = await response.json();
  clearApiResponseCache();
  return parseSyncAllResult(data);
}

/** Stops tracking a synced YouTube playlist without deleting imported items, and clears the client cache. */
export async function removeYouTubeSyncedPlaylist(id: string): Promise<void> {
  await sendYouTubeIntegrationRequest(
    `/api/v1/integrations/youtube/playlists/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    "Could not remove YouTube playlist",
  );
  clearApiResponseCache();
}

export const youtubeLibraryApi: PlatformLibraryApi<YouTubeSavedVideo> = {
  platform: "youtube",

  async listCollections(signal, accountId) {
    const query = new URLSearchParams({ platform: "youtube" });
    if (accountId) {
      query.set("account_id", accountId);
    }
    const load = async () => {
      const data = await requestJson(`/api/v1/collections?${query}`, signal);
      if (!Array.isArray(data)) {
        throw new Error("The YouTube playlists response was invalid.");
      }
      return data.map((entry) =>
        parseLibraryCollectionSummary(entry, "YouTube"),
      ) as LibraryCollection[];
    };
    return signal
      ? load()
      : cacheRequest(`youtube:collections:${accountId ?? "main"}`, load);
  },

  async listItems(
    collectionId,
    page,
    perPage,
    signal,
    options?: ListItemsOptions,
  ) {
    const query = new URLSearchParams({
      platform: "youtube",
      page: String(page),
      per_page: String(perPage),
    });
    if (options?.accountId) {
      query.set("account_id", options.accountId);
    }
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
          throw new Error("This YouTube playlist could not be found.");
        }
        if (error instanceof ApiRequestError) {
          throw new Error(`Could not load YouTube videos (${error.status}).`);
        }
        throw error;
      }
    };
    const cacheKey = `youtube:account:${options?.accountId ?? "main"}:collection:${collectionId}:page:${page}:per-page:${perPage}:source:${options?.source ?? "all"}:q:${trimmedSearch ?? ""}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
