import { buildLoginRedirectPath } from "./auth-redirect";
import type { InstagramSavedPost } from "./platforms/instagram-api";
import type {
  XMediaAttachment,
  XPublicMetrics,
  XSavedPost,
} from "./platforms/x-api";
import {
  extractYouTubeVideoId,
  type YouTubeSavedVideo,
} from "./platforms/youtube-api";
import {
  extractTikTokVideoId,
  type TikTokSavedVideo,
} from "./platforms/tiktok-api";
import type { PinterestSavedPin } from "./platforms/pinterest-api";
import {
  ApiRequestError,
  cacheRequest,
  clearApiResponseCache,
  isRecord,
  parseApiErrorDetails,
  requestJson,
} from "./saved-library-api";
import type {
  AccountSlot,
  CollectionSource,
  LibraryPlatform,
} from "./saved-library-types";

export type PlatformFilter = "all" | LibraryPlatform;

export interface AllSavesCollectionRef {
  id: string;
  name: string;
  source: CollectionSource;
}

export interface AllSavesItem {
  id: string;
  platform: LibraryPlatform;
  platform_account_id: string | null;
  account_slot: AccountSlot | null;
  account_label: string | null;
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
  collections: AllSavesCollectionRef[];
  tweet_created_at: string | null;
  author_avatar_url: string | null;
  media: XMediaAttachment[];
  metrics: XPublicMetrics | null;
  raw_data: Record<string, unknown> | null;
}

export interface PlatformItemCounts {
  total: number;
  instagram: number;
  x: number;
  youtube: number;
  pinterest: number;
  tiktok: number;
}

export interface AllSavesPage {
  items: AllSavesItem[];
  counts: PlatformItemCounts;
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  hasMore: boolean;
  aiSearchEnabled: boolean;
}

export interface AiSearchMatch {
  item: AllSavesItem;
  reason: string;
}

export interface AiSearchResult {
  query: string;
  answer: string;
  matches: AiSearchMatch[];
  counts: PlatformItemCounts;
  searchedCount: number;
  totalCount: number;
  model: string;
  aiSearchUsed: number | null;
  aiSearchLimit: number | null;
  aiSearchRemaining: number | null;
}

export interface AiSearchOptions {
  query: string;
  platform?: PlatformFilter;
  accountSlot?: AccountSlot;
  accountId?: string | null;
  signal?: AbortSignal;
}

export interface ListAllSavesOptions {
  platform?: PlatformFilter;
  accountSlot?: AccountSlot;
  accountId?: string | null;
  query?: string;
  page?: number;
  perPage?: number;
  signal?: AbortSignal;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The library response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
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
  throw new Error("The library response contained an unsupported platform.");
}

function parseCollectionSource(value: unknown): CollectionSource {
  if (value === "import" || value === "manual" || value === "virtual") {
    return value;
  }
  return "import";
}

function parseCollectionRefs(value: unknown): AllSavesCollectionRef[] {
  if (!Array.isArray(value)) return [];
  const refs: AllSavesCollectionRef[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.name !== "string"
    ) {
      continue;
    }
    refs.push({
      id: entry.id,
      name: entry.name,
      source: parseCollectionSource(entry.source),
    });
  }
  return refs;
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

function parseItem(value: unknown): AllSavesItem {
  if (!isRecord(value)) {
    throw new Error("The library item response was invalid.");
  }
  const hashtags =
    Array.isArray(value.hashtags) &&
    value.hashtags.every((tag) => typeof tag === "string")
      ? value.hashtags
      : [];

  const rawData = isRecord(value.raw_data) ? value.raw_data : null;
  const authorObj = rawData && isRecord(rawData.author) ? rawData.author : null;
  const url = requiredString(value.url, "post URL");

  const accountSlot =
    value.account_slot === "main" || value.account_slot === "alt"
      ? value.account_slot
      : null;

  return {
    id: requiredString(value.id, "item ID"),
    platform: parsePlatform(value.platform),
    platform_account_id: nullableString(value.platform_account_id),
    account_slot: accountSlot,
    account_label: nullableString(value.account_label),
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
    collections: parseCollectionRefs(value.collections),
    tweet_created_at: rawData ? nullableString(rawData.tweet_created_at) : null,
    author_avatar_url: authorObj
      ? nullableString(authorObj.profile_image_url)
      : null,
    media: parseMediaList(rawData),
    metrics: parseMetrics(rawData),
    raw_data: rawData,
  };
}

function parseCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function parseAllSavesPage(value: unknown): AllSavesPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    !isRecord(value.counts) ||
    !isRecord(value.pagination)
  ) {
    throw new Error("The library items response was invalid.");
  }

  const {
    page,
    per_page: perPage,
    total_items: totalItems,
    total_pages: totalPages,
    has_more: hasMore,
  } = value.pagination;

  if (
    typeof page !== "number" ||
    typeof totalPages !== "number" ||
    !Number.isInteger(page) ||
    !Number.isInteger(totalPages)
  ) {
    throw new Error("The library pagination metadata was invalid.");
  }

  const items = value.items.map(parseItem);
  return {
    items,
    counts: {
      total: parseCount(value.counts.total),
      instagram: parseCount(value.counts.instagram),
      x: parseCount(value.counts.x),
      youtube: parseCount(value.counts.youtube),
      pinterest: parseCount(value.counts.pinterest),
      tiktok: parseCount(value.counts.tiktok),
    },
    page,
    perPage:
      typeof perPage === "number" && Number.isInteger(perPage) ? perPage : 24,
    totalItems:
      typeof totalItems === "number" && Number.isInteger(totalItems)
        ? totalItems
        : items.length,
    totalPages,
    hasMore: Boolean(hasMore),
    aiSearchEnabled: Boolean(value.ai_search_enabled),
  };
}

function parseAiSearchResult(value: unknown): AiSearchResult {
  if (
    !isRecord(value) ||
    typeof value.query !== "string" ||
    typeof value.answer !== "string" ||
    !Array.isArray(value.matches) ||
    !isRecord(value.counts)
  ) {
    throw new Error("The AI search response was invalid.");
  }

  const matches: AiSearchMatch[] = [];
  for (const entry of value.matches) {
    if (!isRecord(entry) || !isRecord(entry.item)) {
      continue;
    }
    matches.push({
      item: parseItem(entry.item),
      reason:
        typeof entry.reason === "string" && entry.reason.trim().length > 0
          ? entry.reason.trim()
          : "Matches your search context.",
    });
  }

  return {
    query: value.query,
    answer: value.answer,
    matches,
    counts: {
      total: parseCount(value.counts.total),
      instagram: parseCount(value.counts.instagram),
      x: parseCount(value.counts.x),
      youtube: parseCount(value.counts.youtube),
      pinterest: parseCount(value.counts.pinterest),
      tiktok: parseCount(value.counts.tiktok),
    },
    searchedCount: parseCount(value.searched_count),
    totalCount: parseCount(value.total_count),
    model: typeof value.model === "string" ? value.model : "",
    aiSearchUsed: nullableNumber(value.ai_search_used),
    aiSearchLimit: nullableNumber(value.ai_search_limit),
    aiSearchRemaining: nullableNumber(value.ai_search_remaining),
  };
}

/**
 * Fetches a page of saved items across all platforms with optional full-library search
 * and platform filtering. Uses the shared in-memory cache when no AbortSignal is supplied.
 */
export async function listAllSavedItems(
  options: ListAllSavesOptions = {},
): Promise<AllSavesPage> {
  const platform = options.platform ?? "all";
  const page = options.page ?? 1;
  const perPage = options.perPage ?? 24;
  const trimmedQuery = options.query?.trim() ?? "";
  const accountId = options.accountId?.trim() || null;
  const accountSlot = accountId ? null : (options.accountSlot ?? null);

  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  });
  if (platform !== "all") {
    params.set("platform", platform);
  }
  if (accountId) {
    params.set("account_id", accountId);
  } else if (accountSlot) {
    params.set("account_slot", accountSlot);
  }
  if (trimmedQuery) {
    params.set("q", trimmedQuery);
  }

  const path = `/api/v1/items?${params.toString()}`;
  const load = async () => {
    try {
      return parseAllSavesPage(await requestJson(path, options.signal));
    } catch (error) {
      if (error instanceof ApiRequestError) {
        throw new Error(`Could not load your saved library (${error.status}).`);
      }
      throw error;
    }
  };

  const cacheKey = `all-saves:platform:${platform}:account:${accountId ?? accountSlot ?? "main"}:page:${page}:per-page:${perPage}:q:${trimmedQuery}`;
  return options.signal ? load() : cacheRequest(cacheKey, load);
}

/**
 * Runs a context-aware natural-language AI search over the signed-in user's saved library
 * using the backend Gemini integration (`POST /api/v1/items/ai-search`).
 */
export async function aiSearchSavedItems(
  options: AiSearchOptions,
): Promise<AiSearchResult> {
  const query = options.query.trim();
  const platform = options.platform ?? "all";
  const accountId = options.accountId?.trim() || undefined;
  const accountSlot = accountId ? undefined : options.accountSlot;

  const response = await fetch("/api/v1/items/ai-search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query,
      platform: platform === "all" ? undefined : platform,
      account_id: accountId,
      account_slot: accountSlot,
    }),
    cache: "no-store",
    signal: options.signal,
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const serverMessage =
      isRecord(body) && typeof body.error === "string" && body.error.trim()
        ? body.error.trim()
        : `AI search failed (${response.status}).`;
    throw new ApiRequestError(
      serverMessage,
      response.status,
      parseApiErrorDetails(body),
    );
  }

  return parseAiSearchResult(body);
}

/** Adapts a cross-platform `AllSavesItem` into the shape expected by `<InstagramPost />`. */
export function toInstagramPost(item: AllSavesItem): InstagramSavedPost {
  return {
    id: item.id,
    url: item.url,
    canonical_url: item.canonical_url,
    caption: item.caption,
    title: item.title,
    hashtags: item.hashtags,
    owner_name: item.owner_name,
    owner_username: item.owner_username,
    saved_at: item.saved_at,
    membership_source: null,
  };
}

/** Adapts a cross-platform `AllSavesItem` into the shape expected by `<XPost />`. */
export function toXPost(item: AllSavesItem): XSavedPost {
  return {
    id: item.id,
    external_id: item.external_id,
    url: item.url,
    canonical_url: item.canonical_url,
    caption: item.caption,
    title: item.title,
    hashtags: item.hashtags,
    owner_name: item.owner_name,
    owner_username: item.owner_username,
    owner_url: item.owner_url,
    saved_at: item.saved_at,
    membership_source: null,
    tweet_created_at: item.tweet_created_at,
    author_avatar_url: item.author_avatar_url,
    media: item.media,
    metrics: item.metrics,
  };
}

/** Adapts a cross-platform `AllSavesItem` into the shape expected by `<YouTubePost />`. */
export function toYouTubeVideo(item: AllSavesItem): YouTubeSavedVideo {
  const videoId = extractYouTubeVideoId(item.external_id, item.canonical_url);
  const firstThumb = item.media.find(
    (entry) => entry.previewImageUrl || entry.url,
  );
  return {
    id: item.id,
    external_id: videoId ?? item.external_id,
    url: item.url,
    canonical_url: item.canonical_url,
    caption: item.caption,
    title: item.title,
    hashtags: item.hashtags,
    owner_name: item.owner_name,
    owner_username: item.owner_username,
    owner_url: item.owner_url,
    saved_at: item.saved_at,
    membership_source: null,
    thumbnail_url:
      firstThumb?.previewImageUrl ??
      firstThumb?.url ??
      (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null),
  };
}

/** Adapts a cross-platform `AllSavesItem` into the shape expected by `<PinterestPost />`. */
export function toPinterestPin(item: AllSavesItem): PinterestSavedPin {
  const raw = item.raw_data;
  const mediaList: PinterestSavedPin["media"] = [];
  if (raw && Array.isArray(raw.media)) {
    for (const entry of raw.media) {
      if (!isRecord(entry)) continue;
      const url =
        nullableString(entry.url) ?? nullableString(entry.preview_image_url);
      if (!url) continue;
      mediaList.push({
        type: entry.type === "video" ? "video" : "photo",
        url,
        originalUrl: nullableString(entry.original_url),
        altText: nullableString(entry.alt_text),
      });
    }
  }
  if (mediaList.length === 0) {
    for (const entry of item.media) {
      const url = entry.url || entry.previewImageUrl;
      if (!url) continue;
      mediaList.push({
        type: entry.type === "video" ? "video" : "photo",
        url,
        originalUrl: null,
        altText: entry.altText,
      });
    }
  }

  return {
    id: item.id,
    external_id: item.external_id,
    url: item.url,
    canonical_url: item.canonical_url,
    caption: item.caption,
    title: item.title,
    hashtags: item.hashtags,
    owner_name: item.owner_name,
    owner_username: item.owner_username,
    owner_url: item.owner_url,
    saved_at: item.saved_at,
    membership_source: null,
    board_name: raw ? nullableString(raw.board_name) : null,
    canonical_link: raw ? nullableString(raw.canonical_link) : null,
    is_video: raw ? raw.is_video === true : false,
    is_private: raw ? raw.is_private === true : false,
    alive: raw && typeof raw.alive === "boolean" ? raw.alive : true,
    media: mediaList,
  };
}

/** Adapts a cross-platform `AllSavesItem` into the shape expected by `<TikTokPost />`. */
export function toTikTokVideo(item: AllSavesItem): TikTokSavedVideo {
  const videoId = extractTikTokVideoId(item.external_id, item.canonical_url);
  const firstThumb = item.media.find(
    (entry) => entry.previewImageUrl || entry.url,
  );
  return {
    id: item.id,
    external_id: videoId ?? item.external_id,
    url: item.url,
    canonical_url: item.canonical_url,
    caption: item.caption,
    title: item.title,
    hashtags: item.hashtags,
    owner_name: item.owner_name,
    owner_username: item.owner_username,
    owner_url: item.owner_url,
    saved_at: item.saved_at,
    membership_source: null,
    thumbnail_url: firstThumb?.previewImageUrl ?? firstThumb?.url ?? null,
    is_video:
      item.raw_data && typeof item.raw_data.is_video === "boolean"
        ? item.raw_data.is_video
        : true,
  };
}
