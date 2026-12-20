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

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The YouTube response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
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
  onProgress,
  signal,
}: {
  files: File[];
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

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/imports/youtube");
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

export const youtubeLibraryApi: PlatformLibraryApi<YouTubeSavedVideo> = {
  platform: "youtube",

  async listCollections(signal) {
    const load = async () => {
      const data = await requestJson(
        "/api/v1/collections?platform=youtube",
        signal,
      );
      if (!Array.isArray(data)) {
        throw new Error("The YouTube playlists response was invalid.");
      }
      return data.map((entry) =>
        parseLibraryCollectionSummary(entry, "YouTube"),
      ) as LibraryCollection[];
    };
    return signal ? load() : cacheRequest("youtube:collections", load);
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
    const cacheKey = `youtube:collection:${collectionId}:page:${page}:per-page:${perPage}:source:${options?.source ?? "all"}:q:${trimmedSearch ?? ""}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
