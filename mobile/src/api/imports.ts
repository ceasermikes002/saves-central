import { isRecord, type LibraryPlatform } from "@saves-central/core";
import {
  ApiRequestError,
  clearStoredSessionToken,
  getStoredSessionToken,
} from "./client";
import { API_BASE_URL } from "./config";

export type ImportablePlatform =
  | "instagram"
  | "youtube"
  | "pinterest"
  | "tiktok";

export interface ImportFileAsset {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
}

export interface InstagramSlotSelection {
  savedPosts: ImportFileAsset | null;
  savedCollections: ImportFileAsset | null;
  unmatched: ImportFileAsset[];
}

export interface ImportBatchResult {
  id: string;
  platform: ImportablePlatform;
  status: string;
  totalItems: number;
  totalCollections: number;
  importedItems: number;
  importedCollections: number;
  discrepancies: unknown[];
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface UploadArchiveOptions {
  accountId?: string;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

interface ReactNativeFilePart {
  uri: string;
  name: string;
  type: string;
}

const MAX_YOUTUBE_FILES = 200;
const MAX_PINTEREST_FILES = 64;
const MAX_TIKTOK_FILES = 8;

export function isImportablePlatform(
  platform: LibraryPlatform,
): platform is ImportablePlatform {
  return (
    platform === "instagram" ||
    platform === "youtube" ||
    platform === "pinterest" ||
    platform === "tiktok"
  );
}

/**
 * Maps user-selected Instagram JSON files to the exact multipart field names
 * required by `POST /api/v1/imports/instagram` (`saved_posts` and `saved_collections`).
 */
export function classifyInstagramFiles(
  files: readonly ImportFileAsset[],
): InstagramSlotSelection {
  let savedPosts: ImportFileAsset | null = null;
  let savedCollections: ImportFileAsset | null = null;
  const unmatched: ImportFileAsset[] = [];

  for (const file of files) {
    const lower = file.name.trim().toLowerCase();
    if (lower.includes("saved_collections") || lower.includes("collection")) {
      savedCollections = file;
    } else if (lower.includes("saved_posts") || lower.includes("post")) {
      savedPosts = file;
    } else {
      unmatched.push(file);
    }
  }

  return { savedPosts, savedCollections, unmatched };
}

/** Formats a backend discrepancy JSON item into a concise human-readable line. */
export function formatDiscrepancy(entry: unknown): string {
  if (typeof entry === "string") {
    return entry;
  }
  if (!isRecord(entry)) {
    return String(entry);
  }

  const parts: string[] = [];
  for (const key of ["file", "filename", "collection", "url", "pin_id", "video_id"]) {
    const value = entry[key];
    if (typeof value === "string" && value.trim()) {
      parts.push(value.trim());
    }
  }

  const detail =
    (typeof entry.message === "string" && entry.message.trim()) ||
    (typeof entry.reason === "string" && entry.reason.trim()) ||
    (typeof entry.error === "string" && entry.error.trim()) ||
    (typeof entry.kind === "string" && entry.kind.trim()) ||
    null;

  if (parts.length > 0 && detail) {
    return `${parts.join(" · ")}: ${detail}`;
  }
  if (detail) {
    return detail;
  }
  if (parts.length > 0) {
    return parts.join(" · ");
  }
  return JSON.stringify(entry);
}

function appendMultipartFile(
  formData: FormData,
  fieldName: string,
  file: ReactNativeFilePart,
): void {
  // React Native's native XHR FormData transport accepts `{ uri, name, type }`
  // file descriptors directly rather than browser DOM `Blob` instances.
  formData.append(fieldName, file as unknown as Blob);
}

function buildImportFormData(
  platform: ImportablePlatform,
  files: readonly ImportFileAsset[],
): FormData {
  if (files.length === 0) {
    throw new ApiRequestError("Select at least one export file to upload.", 400);
  }

  const formData = new FormData();

  if (platform === "instagram") {
    const { savedPosts, savedCollections } = classifyInstagramFiles(files);
    if (!savedPosts || !savedCollections) {
      const missing: string[] = [];
      if (!savedPosts) missing.push("saved_posts.json");
      if (!savedCollections) missing.push("saved_collections.json");
      throw new ApiRequestError(
        `Instagram imports require both files. Missing: ${missing.join(" and ")}.`,
        400,
      );
    }

    appendMultipartFile(formData, "saved_posts", {
      uri: savedPosts.uri,
      name: savedPosts.name || "saved_posts.json",
      type: savedPosts.mimeType || "application/json",
    });
    appendMultipartFile(formData, "saved_collections", {
      uri: savedCollections.uri,
      name: savedCollections.name || "saved_collections.json",
      type: savedCollections.mimeType || "application/json",
    });
    return formData;
  }

  if (platform === "youtube") {
    if (files.length > MAX_YOUTUBE_FILES) {
      throw new ApiRequestError(
        `Too many CSV files selected (maximum ${MAX_YOUTUBE_FILES}).`,
        400,
      );
    }
    for (const file of files) {
      appendMultipartFile(formData, "files", {
        uri: file.uri,
        name: file.name || "playlist-videos.csv",
        type: file.mimeType || "text/csv",
      });
    }
    return formData;
  }

  if (platform === "tiktok") {
    if (files.length > MAX_TIKTOK_FILES) {
      throw new ApiRequestError(
        `Too many JSON files selected (maximum ${MAX_TIKTOK_FILES}).`,
        400,
      );
    }
    for (const file of files) {
      appendMultipartFile(formData, "files", {
        uri: file.uri,
        name: file.name || "user_data_tiktok.json",
        type: file.mimeType || "application/json",
      });
    }
    return formData;
  }

  if (files.length > MAX_PINTEREST_FILES) {
    throw new ApiRequestError(
      `Too many HTML files selected (maximum ${MAX_PINTEREST_FILES}).`,
      400,
    );
  }
  for (const file of files) {
    appendMultipartFile(formData, "files", {
      uri: file.uri,
      name: file.name || "0001.html",
      type: file.mimeType || "text/html",
    });
  }
  return formData;
}

function parseBatchResponse(
  raw: unknown,
  fallbackPlatform: ImportablePlatform,
): ImportBatchResult {
  if (!isRecord(raw) || typeof raw.id !== "string") {
    throw new Error("The import batch response was invalid.");
  }

  const num = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;

  const platform =
    raw.platform === "instagram" ||
    raw.platform === "youtube" ||
    raw.platform === "pinterest" ||
    raw.platform === "tiktok"
      ? raw.platform
      : fallbackPlatform;

  return {
    id: raw.id,
    platform,
    status: typeof raw.status === "string" ? raw.status : "completed",
    totalItems: num(raw.total_items),
    totalCollections: num(raw.total_collections),
    importedItems: num(raw.imported_items),
    importedCollections: num(raw.imported_collections),
    discrepancies: Array.isArray(raw.discrepancies) ? raw.discrepancies : [],
    errorMessage:
      typeof raw.error_message === "string" && raw.error_message.trim()
        ? raw.error_message.trim()
        : null,
    startedAt:
      typeof raw.started_at === "string"
        ? raw.started_at
        : new Date().toISOString(),
    completedAt:
      typeof raw.completed_at === "string" ? raw.completed_at : null,
  };
}

/**
 * Uploads platform export files as `multipart/form-data` to `POST /api/v1/imports/:platform`.
 *
 * Uses `XMLHttpRequest` so native iOS and Android networking layers report
 * incremental upload progress (`0..1`) without buffering multi-megabyte exports
 * through JavaScript.
 */
export async function uploadPlatformArchive(
  platform: ImportablePlatform,
  files: readonly ImportFileAsset[],
  options: UploadArchiveOptions = {},
): Promise<ImportBatchResult> {
  const formData = buildImportFormData(platform, files);
  const token = await getStoredSessionToken();
  const baseEndpoint = `${API_BASE_URL}/api/v1/imports/${platform}`;
  const endpoint = options.accountId
    ? `${baseEndpoint}?account_id=${encodeURIComponent(options.accountId)}`
    : baseEndpoint;

  return new Promise<ImportBatchResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanupSignal = () => {
      if (options.signal) {
        options.signal.removeEventListener("abort", handleAbort);
      }
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject(error);
    };

    const handleAbort = () => {
      xhr.abort();
      fail(new ApiRequestError("Upload cancelled.", 0, "aborted"));
    };

    if (options.signal?.aborted) {
      fail(new ApiRequestError("Upload cancelled.", 0, "aborted"));
      return;
    }
    options.signal?.addEventListener("abort", handleAbort);

    xhr.open("POST", endpoint);
    xhr.setRequestHeader("Accept", "application/json");
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }

    if (xhr.upload && options.onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const ratio = Math.max(0, Math.min(1, event.loaded / event.total));
          options.onProgress?.(ratio);
        }
      };
    }

    xhr.onerror = () => {
      fail(
        new ApiRequestError(
          "Could not reach the server to upload your archive. Check your connection and try again.",
          0,
          "network_error",
        ),
      );
    };

    xhr.ontimeout = () => {
      fail(
        new ApiRequestError(
          "The archive upload timed out. Try again on a faster connection.",
          408,
          "timeout",
        ),
      );
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();

      const status = xhr.status;
      if (status === 401) {
        clearStoredSessionToken().catch(() => {});
        reject(new ApiRequestError("Your session has expired. Sign in again.", 401));
        return;
      }

      let parsed: unknown = null;
      if (xhr.responseText) {
        try {
          parsed = JSON.parse(xhr.responseText);
        } catch {
          parsed = null;
        }
      }

      if (status < 200 || status >= 300) {
        const message =
          isRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim()
            : `Import upload failed (${status}).`;
        const code =
          isRecord(parsed) && typeof parsed.code === "string"
            ? parsed.code
            : undefined;
        reject(new ApiRequestError(message, status, code));
        return;
      }

      try {
        options.onProgress?.(1);
        resolve(parseBatchResponse(parsed, platform));
      } catch (error) {
        reject(
          error instanceof Error
            ? error
            : new Error("Failed to parse import batch response."),
        );
      }
    };

    xhr.send(formData);
  });
}

export const uploadArchiveImport = uploadPlatformArchive;
