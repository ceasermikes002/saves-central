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
  AccountSlot,
  LibraryCollection,
  LibraryItemBase,
  LibraryPage,
  ListItemsOptions,
  PlatformLibraryApi,
} from "../saved-library-types";

export interface XMediaAttachment {
  mediaKey: string;
  type: string;
  url: string | null;
  previewImageUrl: string | null;
  altText: string | null;
}

export interface XPublicMetrics {
  likeCount: number | null;
  retweetCount: number | null;
  replyCount: number | null;
  bookmarkCount: number | null;
}

export interface XSavedPost extends LibraryItemBase {
  id: string;
  external_id: string | null;
  url: string;
  canonical_url?: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  owner_name: string | null;
  owner_username: string | null;
  owner_url: string | null;
  saved_at: string | null;
  tweet_created_at: string | null;
  author_avatar_url: string | null;
  media: XMediaAttachment[];
  metrics: XPublicMetrics | null;
}

export interface XConnectionStatus {
  configured: boolean;
  connected: boolean;
  status: string | null;
  accountId: string | null;
  accountSlot: AccountSlot | null;
  accountLabel: string | null;
  xUserId: string | null;
  xUsername: string | null;
  xDisplayName: string | null;
  syncInProgress: boolean;
  lastSyncedAt: string | null;
  lastManualSyncAt: string | null;
  nextManualSyncAt: string | null;
  nextScheduledSyncAt: string | null;
  canManualSync: boolean;
  lastSyncError: string | null;
  lastBatchId: string | null;
  totalSavedItems: number;
  autoSyncIntervalDays: number;
  manualSyncCooldownHours: number;
}

export interface XSyncResult {
  batchId: string;
  status: string;
  fetchedItems: number;
  newItems: number;
  importedCollections: number;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The X response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseCollection(value: unknown): LibraryCollection {
  return parseLibraryCollectionSummary(value, "X");
}

function parseMediaList(rawData: unknown): XMediaAttachment[] {
  if (!isRecord(rawData) || !Array.isArray(rawData.media)) return [];
  const items: XMediaAttachment[] = [];
  for (let idx = 0; idx < rawData.media.length; idx += 1) {
    const entry = rawData.media[idx];
    if (!isRecord(entry)) continue;
    const url = nullableString(entry.url);
    const previewImageUrl = nullableString(entry.preview_image_url);
    if (!url && !previewImageUrl) continue;
    items.push({
      mediaKey:
        typeof entry.media_key === "string" && entry.media_key.length > 0
          ? entry.media_key
          : `media-${idx}`,
      type: typeof entry.type === "string" ? entry.type : "photo",
      url,
      previewImageUrl,
      altText: nullableString(entry.alt_text),
    });
  }
  return items;
}

function parseMetrics(rawData: unknown): XPublicMetrics | null {
  if (!isRecord(rawData) || !isRecord(rawData.public_metrics)) return null;
  const metrics = rawData.public_metrics;
  return {
    likeCount: nullableNumber(metrics.like_count),
    retweetCount: nullableNumber(metrics.retweet_count),
    replyCount: nullableNumber(metrics.reply_count),
    bookmarkCount: nullableNumber(metrics.bookmark_count),
  };
}

function parsePost(value: unknown): XSavedPost {
  if (!isRecord(value)) {
    throw new Error("The X saved-post response was invalid.");
  }
  const hashtags =
    Array.isArray(value.hashtags) &&
    value.hashtags.every((tag) => typeof tag === "string")
      ? value.hashtags
      : [];

  const rawData = isRecord(value.raw_data) ? value.raw_data : null;
  const authorObj = rawData && isRecord(rawData.author) ? rawData.author : null;

  return {
    id: requiredString(value.id, "post ID"),
    external_id: nullableString(value.external_id),
    url: requiredString(value.url, "post URL"),
    canonical_url: nullableString(value.canonical_url) ?? undefined,
    caption: nullableString(value.caption),
    title: nullableString(value.title),
    hashtags,
    owner_name: nullableString(value.owner_name),
    owner_username: nullableString(value.owner_username),
    owner_url: nullableString(value.owner_url),
    saved_at: nullableString(value.saved_at),
    membership_source: parseMembershipSource(value.membership_source),
    tweet_created_at: rawData ? nullableString(rawData.tweet_created_at) : null,
    author_avatar_url: authorObj
      ? nullableString(authorObj.profile_image_url)
      : null,
    media: parseMediaList(rawData),
    metrics: parseMetrics(rawData),
  };
}

function parseItemsPage(value: unknown): LibraryPage<XSavedPost> {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    !isRecord(value.pagination)
  ) {
    throw new Error("The X saved-post page response was invalid.");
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
    throw new Error("The X saved-post pagination was invalid.");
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

function parseConnectionStatus(value: unknown): XConnectionStatus {
  if (!isRecord(value)) {
    throw new Error("Invalid X connection status response.");
  }
  const accountSlot =
    value.account_slot === "main" || value.account_slot === "alt"
      ? value.account_slot
      : null;
  return {
    configured: Boolean(value.configured),
    connected: Boolean(value.connected),
    status: nullableString(value.status),
    accountId: nullableString(value.account_id),
    accountSlot,
    accountLabel: nullableString(value.account_label),
    xUserId: nullableString(value.x_user_id),
    xUsername: nullableString(value.x_username),
    xDisplayName: nullableString(value.x_display_name),
    syncInProgress: Boolean(value.sync_in_progress),
    lastSyncedAt: nullableString(value.last_synced_at),
    lastManualSyncAt: nullableString(value.last_manual_sync_at),
    nextManualSyncAt: nullableString(value.next_manual_sync_at),
    nextScheduledSyncAt: nullableString(value.next_scheduled_sync_at),
    canManualSync: Boolean(value.can_manual_sync),
    lastSyncError: nullableString(value.last_sync_error),
    lastBatchId: nullableString(value.last_batch_id),
    totalSavedItems:
      typeof value.total_saved_items === "number" ? value.total_saved_items : 0,
    autoSyncIntervalDays:
      typeof value.auto_sync_interval_days === "number"
        ? value.auto_sync_interval_days
        : 14,
    manualSyncCooldownHours:
      typeof value.manual_sync_cooldown_hours === "number"
        ? value.manual_sync_cooldown_hours
        : 24,
  };
}

export async function getXConnectionStatus(
  signal?: AbortSignal,
  accountId?: string | null,
): Promise<XConnectionStatus> {
  const suffix = accountId
    ? `?account_id=${encodeURIComponent(accountId)}`
    : "";
  const data = await requestJson(
    `/api/v1/integrations/x/status${suffix}`,
    signal,
  );
  return parseConnectionStatus(data);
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
          ? parsed.error
          : fallback;
      return { message, details: parseApiErrorDetails(parsed) };
    }
  } catch {
    // Ignore parse failure and fall back.
  }
  return { message: fallback, details: {} };
}

export async function startXConnect(
  accountId?: string | null,
): Promise<string> {
  const body: { client: "web"; account_id?: string } = { client: "web" };
  if (accountId) {
    body.account_id = accountId;
  }
  const response = await fetch("/api/v1/integrations/x/connect", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    const { message, details } = await readErrorPayload(
      response,
      `Could not start X authorization (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }
  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data.authorize_url !== "string") {
    throw new Error("Missing X authorization URL.");
  }
  return data.authorize_url;
}

export async function syncXBookmarks(
  accountId?: string | null,
): Promise<XSyncResult> {
  const suffix = accountId
    ? `?account_id=${encodeURIComponent(accountId)}`
    : "";
  const response = await fetch(`/api/v1/integrations/x/sync${suffix}`, {
    method: "POST",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    const { message, details } = await readErrorPayload(
      response,
      `Could not sync X bookmarks (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }
  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("Invalid X sync response.");
  }
  clearApiResponseCache();
  return {
    batchId: requiredString(data.batch_id, "batch ID"),
    status: requiredString(data.status, "status"),
    fetchedItems:
      typeof data.fetched_items === "number" ? data.fetched_items : 0,
    newItems: typeof data.new_items === "number" ? data.new_items : 0,
    importedCollections:
      typeof data.imported_collections === "number"
        ? data.imported_collections
        : 0,
  };
}

export async function disconnectXAccount(
  accountId?: string | null,
): Promise<void> {
  const suffix = accountId
    ? `?account_id=${encodeURIComponent(accountId)}`
    : "";
  const response = await fetch(`/api/v1/integrations/x/disconnect${suffix}`, {
    method: "DELETE",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    const { message, details } = await readErrorPayload(
      response,
      `Could not disconnect X account (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }
  clearApiResponseCache();
}

export const xLibraryApi: PlatformLibraryApi<XSavedPost> = {
  platform: "x",

  async listCollections(signal, accountId) {
    const query = new URLSearchParams({ platform: "x" });
    if (accountId) {
      query.set("account_id", accountId);
    }
    const load = async () => {
      const data = await requestJson(`/api/v1/collections?${query}`, signal);
      if (!Array.isArray(data)) {
        throw new Error("The X collections response was invalid.");
      }
      return data.map(parseCollection);
    };
    return signal
      ? load()
      : cacheRequest(`x:collections:${accountId ?? "main"}`, load);
  },

  async listItems(
    collectionId,
    page,
    perPage,
    signal,
    options?: ListItemsOptions,
  ) {
    const query = new URLSearchParams({
      platform: "x",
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
          throw new Error("This X collection could not be found.");
        }
        if (error instanceof ApiRequestError) {
          throw new Error(`Could not load X bookmarks (${error.status}).`);
        }
        throw error;
      }
    };
    const cacheKey = `x:account:${options?.accountId ?? "main"}:collection:${collectionId}:page:${page}:per-page:${perPage}:source:${options?.source ?? "all"}:q:${trimmedSearch ?? ""}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
