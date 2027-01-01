import { buildLoginRedirectPath } from "./auth-redirect";
import {
  ApiRequestError,
  cacheRequest,
  clearApiResponseCache,
  isRecord,
  parseApiErrorDetails,
  requestJson,
  type ApiErrorDetails,
} from "./saved-library-api";
import type { AccountSlot, LibraryPlatform } from "./saved-library-types";

export type { AccountSlot } from "./saved-library-types";

export const MAX_ACCOUNT_LABEL_LENGTH = 40;

export interface PlatformAccount {
  id: string;
  platform: LibraryPlatform;
  slot: AccountSlot;
  label: string;
  itemCount: number;
  collectionCount: number;
  createdAt: string;
}

export interface DeletePlatformAccountResult {
  deletedAccountId: string;
  platform: LibraryPlatform;
  deletedItems: number;
  deletedCollections: number;
}

function parsePlatform(value: unknown): LibraryPlatform {
  if (
    value === "instagram" ||
    value === "x" ||
    value === "youtube" ||
    value === "pinterest" ||
    value === "tiktok"
  ) {
    return value;
  }
  throw new Error("The platform accounts response contained an invalid platform.");
}

function parseAccountSlot(value: unknown): AccountSlot {
  if (value === "main" || value === "alt") {
    return value;
  }
  throw new Error("The platform accounts response contained an invalid slot.");
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

function parsePlatformAccount(value: unknown): PlatformAccount {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.label !== "string"
  ) {
    throw new Error("The platform account response was invalid.");
  }

  return {
    id: value.id,
    platform: parsePlatform(value.platform),
    slot: parseAccountSlot(value.slot),
    label: value.label,
    itemCount: nonNegativeInt(value.item_count),
    collectionCount: nonNegativeInt(value.collection_count),
    createdAt: typeof value.created_at === "string" ? value.created_at : "",
  };
}

function sortAccounts(accounts: PlatformAccount[]): PlatformAccount[] {
  return [...accounts].sort((a, b) => {
    if (a.platform !== b.platform) {
      return a.platform.localeCompare(b.platform);
    }
    if (a.slot !== b.slot) {
      return a.slot === "main" ? -1 : 1;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

async function readErrorPayload(
  response: Response,
  fallback: string,
): Promise<{ message: string; details: ApiErrorDetails }> {
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed)) {
      const message =
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : fallback;
      return { message, details: parseApiErrorDetails(parsed) };
    }
  } catch {
    // Ignore non-JSON bodies and use fallback.
  }
  return { message: fallback, details: {} };
}

async function mutatePlatformAccount(
  url: string,
  init: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
  fallbackError: string,
): Promise<unknown> {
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
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  if (!response.ok) {
    const { message, details } = await readErrorPayload(
      response,
      `${fallbackError} (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }

  const data: unknown = await response.json();
  clearApiResponseCache();
  return data;
}

/**
 * Lists the signed-in user's platform accounts across all platforms, or for a single
 * platform (which auto-provisions the platform's `main` account on the backend).
 */
export async function listPlatformAccounts(
  platform?: LibraryPlatform,
  options?: { signal?: AbortSignal; bypassCache?: boolean },
): Promise<PlatformAccount[]> {
  const suffix = platform ? `?platform=${encodeURIComponent(platform)}` : "";
  const path = `/api/v1/platform-accounts${suffix}`;

  const load = async (signal?: AbortSignal) => {
    const data = await requestJson(path, signal);
    if (!isRecord(data) || !Array.isArray(data.accounts)) {
      throw new Error("The platform accounts response was invalid.");
    }
    return sortAccounts(data.accounts.map(parsePlatformAccount));
  };

  if (options?.bypassCache || options?.signal) {
    return load(options?.signal);
  }
  return cacheRequest(`platform-accounts:${platform ?? "all"}`, () => load());
}

/**
 * Creates the `alt` social media account slot for `platform`.
 * Throws `ApiRequestError` with status `402` and `code: "pro_required"` when
 * `multi_account_enabled` is not active.
 */
export async function createAltPlatformAccount(
  platform: LibraryPlatform,
  label?: string,
): Promise<PlatformAccount> {
  const trimmedLabel = label?.trim();
  const payload: { platform: LibraryPlatform; label?: string } = { platform };
  if (trimmedLabel) {
    payload.label = trimmedLabel;
  }

  const data = await mutatePlatformAccount(
    "/api/v1/platform-accounts",
    { method: "POST", body: payload },
    "Could not add Alt account",
  );
  return parsePlatformAccount(data);
}

/**
 * Renames either the `main` or `alt` account on a platform (allowed even if Pro expired).
 */
export async function renamePlatformAccount(
  accountId: string,
  label: string,
): Promise<PlatformAccount> {
  const data = await mutatePlatformAccount(
    `/api/v1/platform-accounts/${encodeURIComponent(accountId)}`,
    { method: "PATCH", body: { label: label.trim() } },
    "Could not rename account",
  );
  return parsePlatformAccount(data);
}

/**
 * Permanently deletes an `alt` account along with its isolated saves, collections,
 * import history, and sync connections (allowed even if Pro expired).
 */
export async function deletePlatformAccount(
  accountId: string,
): Promise<DeletePlatformAccountResult> {
  const data = await mutatePlatformAccount(
    `/api/v1/platform-accounts/${encodeURIComponent(accountId)}`,
    { method: "DELETE" },
    "Could not delete Alt account",
  );

  if (!isRecord(data) || typeof data.deleted_account_id !== "string") {
    throw new Error("The delete-account response was invalid.");
  }

  return {
    deletedAccountId: data.deleted_account_id,
    platform: parsePlatform(data.platform),
    deletedItems: nonNegativeInt(data.deleted_items),
    deletedCollections: nonNegativeInt(data.deleted_collections),
  };
}
