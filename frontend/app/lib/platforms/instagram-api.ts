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

export interface InstagramSavedPost extends LibraryItemBase {
  id: string;
  url: string;
  canonical_url?: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  owner_name: string | null;
  owner_username: string | null;
  saved_at: string | null;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The Instagram response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return requiredString(value, field);
}

function parseCollection(value: unknown): LibraryCollection {
  return parseLibraryCollectionSummary(value, "Instagram");
}

function parsePost(value: unknown): InstagramSavedPost {
  if (!isRecord(value)) {
    throw new Error("The Instagram saved-post response was invalid.");
  }
  if (!Array.isArray(value.hashtags) || !value.hashtags.every((tag) => typeof tag === "string")) {
    throw new Error("The Instagram post response has invalid hashtags.");
  }

  return {
    id: requiredString(value.id, "post ID"),
    url: requiredString(value.url, "post URL"),
    canonical_url: nullableString(value.canonical_url, "canonical URL") ?? undefined,
    caption: nullableString(value.caption, "caption"),
    title: nullableString(value.title, "title"),
    hashtags: value.hashtags,
    owner_name: nullableString(value.owner_name, "owner name"),
    owner_username: nullableString(value.owner_username, "owner username"),
    saved_at: nullableString(value.saved_at, "saved date"),
    membership_source: parseMembershipSource(value.membership_source),
  };
}

function parseItemsPage(value: unknown): LibraryPage<InstagramSavedPost> {
  if (!isRecord(value) || !Array.isArray(value.items) || !isRecord(value.pagination)) {
    throw new Error("The Instagram saved-post page response was invalid.");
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
    throw new Error("The Instagram saved-post pagination was invalid.");
  }

  const items = value.items.map(parsePost);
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

export const INSTAGRAM_MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export interface InstagramImportDiscrepancy {
  collection: string;
  url: string;
  reason: string;
}

export interface InstagramImportBatch {
  id: string;
  status: string;
  totalItems: number;
  totalCollections: number;
  importedItems: number;
  importedCollections: number;
  discrepancies: InstagramImportDiscrepancy[];
  completedAt: string | null;
}

export interface InstagramImportProgress {
  phase: "uploading" | "processing";
  percent: number;
}

function parseDiscrepancy(value: unknown): InstagramImportDiscrepancy | null {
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

function parseImportBatch(value: unknown): InstagramImportBatch {
  if (!isRecord(value)) {
    throw new Error("The Instagram import response was invalid.");
  }

  const discrepancies = Array.isArray(value.discrepancies)
    ? value.discrepancies
        .map(parseDiscrepancy)
        .filter((item): item is InstagramImportDiscrepancy => item !== null)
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
    completedAt: nullableString(value.completed_at, "completion time"),
  };
}

function parseErrorMessage(responseText: string, status: number): string {
  if (status === 413) {
    return "Your combined upload exceeds the 50 MB limit.";
  }
  if (responseText) {
    try {
      const parsed: unknown = JSON.parse(responseText);
      if (isRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim()) {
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
 * Uploads both Instagram export JSON files (`saved_posts` and `saved_collections`),
 * reports upload/processing progress, and clears the client library cache on success.
 */
export function importInstagramExport({
  savedPosts,
  savedCollections,
  accountId,
  onProgress,
  signal,
}: {
  savedPosts: File;
  savedCollections: File;
  accountId?: string | null;
  onProgress?: (progress: InstagramImportProgress) => void;
  signal?: AbortSignal;
}): Promise<InstagramImportBatch> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Import cancelled.", "AbortError"));
      return;
    }

    const formData = new FormData();
    formData.append("saved_posts", savedPosts, savedPosts.name);
    formData.append("saved_collections", savedCollections, savedCollections.name);

    const suffix = accountId
      ? `?account_id=${encodeURIComponent(accountId)}`
      : "";
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/v1/imports/instagram${suffix}`);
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
        percent: Math.max(8, Math.round(ratio * 75)),
      });
    };

    xhr.upload.onload = () => {
      onProgress?.({
        phase: "processing",
        percent: 86,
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
              : new Error("Could not read the Instagram import result."),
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
          "Network error while uploading your Instagram export. Check your connection and try again.",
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

export const instagramLibraryApi: PlatformLibraryApi<InstagramSavedPost> = {
  platform: "instagram",

  async listCollections(signal, accountId) {
    const query = new URLSearchParams({ platform: "instagram" });
    if (accountId) {
      query.set("account_id", accountId);
    }
    const load = async () => {
      const data = await requestJson(`/api/v1/collections?${query}`, signal);
      if (!Array.isArray(data)) {
        throw new Error("The Instagram collections response was invalid.");
      }
      return data.map(parseCollection);
    };
    return signal
      ? load()
      : cacheRequest(`instagram:collections:${accountId ?? "main"}`, load);
  },

  async listItems(
    collectionId,
    page,
    perPage,
    signal,
    options?: ListItemsOptions,
  ) {
    const query = new URLSearchParams({
      platform: "instagram",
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
          throw new Error("This Instagram collection could not be found.");
        }
        if (error instanceof ApiRequestError) {
          throw new Error(`Could not load Instagram posts (${error.status}).`);
        }
        throw error;
      }
    };
    const cacheKey = `instagram:account:${options?.accountId ?? "main"}:collection:${collectionId}:page:${page}:per-page:${perPage}:source:${options?.source ?? "all"}:q:${trimmedSearch ?? ""}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
