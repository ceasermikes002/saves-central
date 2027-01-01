import type {
  AccountOverview,
  AccountSlot,
  AiSearchMatch,
  AiSearchResult,
  AllSavesCollectionRef,
  AllSavesPage,
  AuthUser,
  BillingEntitlements,
  BillingPlan,
  BillingProvider,
  BillingProviderAvailability,
  BillingStatus,
  BillingSubscriptionSummary,
  CollectionItemsPage,
  CollectionSource,
  DeleteCollectionResult,
  DeletePlatformAccountResult,
  LibraryCollection,
  LibraryItem,
  LibraryPlatform,
  ManagementPlatform,
  ManualImportStatus,
  MembershipSource,
  MobileAuthResult,
  PlatformAccount,
  PlatformItemCounts,
  PostMediaAttachment,
  SubscriptionStatus,
  XConnectionStatus,
  XPublicMetrics,
  XSyncResult,
} from "./types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`Response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parsePlatform(value: unknown): LibraryPlatform {
  if (
    value === "instagram" ||
    value === "x" ||
    value === "youtube" ||
    value === "pinterest" ||
    value === "tiktok"
  ) {
    return value;
  }
  throw new Error(`Unsupported platform "${String(value)}".`);
}

export function parseCollectionSource(value: unknown): CollectionSource {
  if (value === "manual" || value === "virtual" || value === "import") {
    return value;
  }
  return "import";
}

export function parseMembershipSource(value: unknown): MembershipSource | null {
  if (value === "manual" || value === "import") {
    return value;
  }
  return null;
}

/** Parses an optional account slot token (`"main"` or `"alt"`), returning `null` otherwise. */
export function parseAccountSlot(value: unknown): AccountSlot | null {
  const normalized = normalizedEnumToken(value);
  if (normalized === "main" || normalized === "alt") {
    return normalized;
  }
  return null;
}

/**
 * Parses a single platform account summary (`Main` or `Alt` slot) returned by
 * `/api/v1/platform-accounts` or embedded in `/api/v1/account`.
 */
export function parsePlatformAccount(value: unknown): PlatformAccount {
  if (!isRecord(value)) {
    throw new Error("The platform account payload was invalid.");
  }
  const id = requiredString(value.id, "platform account ID").trim();
  if (!id) {
    throw new Error("Response is missing a valid platform account ID.");
  }
  const slot = parseAccountSlot(value.slot);
  if (!slot) {
    throw new Error(`Unsupported platform account slot "${String(value.slot)}".`);
  }
  const label = requiredString(value.label, "platform account label").trim();
  if (!label) {
    throw new Error("Response is missing a valid platform account label.");
  }

  return {
    id,
    platform: parsePlatform(value.platform),
    slot,
    label,
    itemCount: nonNegativeNumber(value.item_count ?? value.itemCount, 0),
    collectionCount: nonNegativeNumber(
      value.collection_count ?? value.collectionCount,
      0,
    ),
    createdAt: nullableString(value.created_at ?? value.createdAt) ?? "",
  };
}

/**
 * Parses a list of platform accounts from either a bare array or an
 * `{ accounts: [...] }` envelope.
 */
export function parsePlatformAccountList(value: unknown): PlatformAccount[] {
  const rows = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.accounts)
      ? value.accounts
      : null;
  if (!rows) {
    throw new Error("The platform accounts response was invalid.");
  }
  return rows.map((entry) => parsePlatformAccount(entry));
}

/** Parses the cascade summary returned by `DELETE /api/v1/platform-accounts/:id`. */
export function parseDeletePlatformAccountResult(
  value: unknown,
): DeletePlatformAccountResult {
  if (!isRecord(value)) {
    throw new Error("The delete platform account response was invalid.");
  }
  const deletedAccountId = requiredString(
    value.deleted_account_id ?? value.deletedAccountId,
    "deleted_account_id",
  ).trim();
  if (!deletedAccountId) {
    throw new Error("Response is missing a valid deleted_account_id.");
  }
  return {
    deletedAccountId,
    platform: parsePlatform(value.platform),
    deletedItems: nonNegativeNumber(
      value.deleted_items ?? value.deletedItems,
      0,
    ),
    deletedCollections: nonNegativeNumber(
      value.deleted_collections ?? value.deletedCollections,
      0,
    ),
  };
}

/** Extracts a numeric TikTok video ID from `externalId` or a TikTok web/share URL. */
export function extractTikTokVideoId(
  externalId: string | null | undefined,
  url: string,
): string | null {
  if (externalId && /^\d{6,32}$/.test(externalId.trim())) {
    return externalId.trim();
  }
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (parts[i] === "video" || parts[i] === "photo" || parts[i] === "v") {
        const rawSegment = parts[i + 1];
        if (!rawSegment) continue;
        const candidate = rawSegment.replace(/\.html$/i, "");
        if (/^\d{6,32}$/.test(candidate)) {
          return candidate;
        }
      }
    }
  } catch {
    // Ignore unparseable URLs.
  }
  return null;
}

/** Extracts a YouTube video ID from `externalId` or a standard watch/shorts/youtu.be URL. */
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

export function formatAuthErrorMessage(
  rawCode: string | null,
  status: number,
): string {
  switch (rawCode?.trim().toLowerCase()) {
    case "invalid credentials":
      return "Incorrect email or password.";
    case "email already in use":
      return "An account with this email already exists.";
    case "password too weak":
      return "Password must be at least 8 characters long.";
    case "session not found or expired":
      return "Your session has expired. Sign in again.";
    case "email not verified":
      return "Verify your email address before signing in.";
    case "token invalid or expired":
      return "This link is invalid or has expired. Request a new link.";
    default:
      if (rawCode && rawCode.trim()) return rawCode.trim();
      if (status === 502 || status === 503) {
        return "Could not reach the backend server. Please try again shortly.";
      }
      return `Authentication request failed (${status}).`;
  }
}

export function parseAuthUser(value: unknown): AuthUser {
  if (
    !isRecord(value) ||
    typeof value.id !== "number" ||
    typeof value.email !== "string"
  ) {
    throw new Error("The authentication user payload was invalid.");
  }

  return {
    id: value.id,
    email: value.email,
    name: nullableString(value.name),
    image: nullableString(value.image),
    emailVerifiedAt: nullableString(value.email_verified_at),
  };
}

export function parseMobileAuthResult(value: unknown): MobileAuthResult {
  if (!isRecord(value)) {
    throw new Error("The authentication response was invalid.");
  }
  const user = parseAuthUser(value.user);
  const token = nullableString(value.token);
  const requiresVerification =
    typeof value.requires_verification === "boolean"
      ? value.requires_verification
      : token === null;

  return { user, token, requiresVerification };
}

export function parseLibraryCollectionSummary(
  value: unknown,
  platform: LibraryPlatform,
): LibraryCollection {
  if (!isRecord(value) || typeof value.item_count !== "number") {
    throw new Error(`The ${platform} collections response was invalid.`);
  }
  return {
    id: requiredString(value.id, "collection ID"),
    platform,
    name: requiredString(value.name, "collection name"),
    source: parseCollectionSource(value.source),
    itemCount: value.item_count,
    importedItemCount:
      typeof value.imported_item_count === "number"
        ? value.imported_item_count
        : 0,
    manualItemCount:
      typeof value.manual_item_count === "number"
        ? value.manual_item_count
        : 0,
    platformAccountId: nullableString(
      value.platform_account_id ?? value.platformAccountId,
    ),
  };
}

function parseMediaList(
  platform: LibraryPlatform,
  externalId: string | null,
  url: string,
  rawData: unknown,
): PostMediaAttachment[] {
  const results: PostMediaAttachment[] = [];
  if (isRecord(rawData) && Array.isArray(rawData.media)) {
    for (const entry of rawData.media) {
      if (!isRecord(entry)) continue;
      const previewImageUrl = nullableString(entry.preview_image_url);
      const resolvedUrl = nullableString(entry.url) ?? previewImageUrl;
      if (!resolvedUrl) continue;
      const rawType = typeof entry.type === "string" ? entry.type.toLowerCase() : "photo";
      const type: PostMediaAttachment["type"] =
        rawType === "video"
          ? "video"
          : rawType === "animated_gif"
            ? "animated_gif"
            : "photo";
      results.push({
        type,
        url: resolvedUrl,
        originalUrl: nullableString(entry.original_url),
        previewImageUrl,
        altText: nullableString(entry.alt_text),
      });
    }
  }

  if (platform === "youtube" && results.length === 0) {
    const videoId = extractYouTubeVideoId(externalId, url);
    if (videoId) {
      const thumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      results.push({
        type: "video",
        url: thumb,
        originalUrl: null,
        previewImageUrl: thumb,
        altText: null,
      });
    }
  }

  return results;
}

function parseMetrics(rawData: unknown): XPublicMetrics | null {
  if (!isRecord(rawData) || !isRecord(rawData.public_metrics)) return null;
  const m = rawData.public_metrics;
  const likeCount = nullableNumber(m.like_count);
  const retweetCount = nullableNumber(m.retweet_count);
  const replyCount = nullableNumber(m.reply_count);
  const bookmarkCount = nullableNumber(m.bookmark_count);
  if (
    likeCount === null &&
    retweetCount === null &&
    replyCount === null &&
    bookmarkCount === null
  ) {
    return null;
  }
  return { likeCount, retweetCount, replyCount, bookmarkCount };
}

function parseCollectionRefs(value: unknown): AllSavesCollectionRef[] {
  if (!Array.isArray(value)) return [];
  const refs: AllSavesCollectionRef[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const id = nullableString(entry.id);
    const name = nullableString(entry.name);
    if (!id || !name) continue;
    refs.push({
      id,
      name,
      source: parseCollectionSource(entry.source),
    });
  }
  return refs;
}

export function parseLibraryItem(
  value: unknown,
  fallbackPlatform?: LibraryPlatform,
): LibraryItem {
  if (!isRecord(value)) {
    throw new Error("The saved-item payload was invalid.");
  }
  const platform =
    value.platform !== undefined
      ? parsePlatform(value.platform)
      : fallbackPlatform
        ? fallbackPlatform
        : parsePlatform(value.platform);
  const url = requiredString(value.url, "item URL");
  const externalId = nullableString(value.external_id);
  const rawData = isRecord(value.raw_data) ? value.raw_data : null;
  const hashtags = Array.isArray(value.hashtags)
    ? value.hashtags.filter((tag): tag is string => typeof tag === "string")
    : [];

  return {
    id: requiredString(value.id, "item ID"),
    platform,
    externalId,
    url,
    canonicalUrl: nullableString(value.canonical_url) ?? url,
    caption: nullableString(value.caption),
    title: nullableString(value.title),
    hashtags,
    ownerName: nullableString(value.owner_name),
    ownerUsername: nullableString(value.owner_username),
    ownerUrl: nullableString(value.owner_url),
    savedAt: nullableString(value.saved_at),
    createdAt: rawData ? nullableString(rawData.tweet_created_at) : null,
    collections: parseCollectionRefs(value.collections),
    membershipSource: parseMembershipSource(value.membership_source),
    media: parseMediaList(platform, externalId, url, rawData),
    metrics: parseMetrics(rawData),
    boardName: rawData ? nullableString(rawData.board_name) : null,
    isPrivate: Boolean(rawData && rawData.is_private === true),
    alive: rawData && typeof rawData.alive === "boolean" ? rawData.alive : true,
    isVideo: Boolean(rawData && rawData.is_video === true),
    platformAccountId: nullableString(
      value.platform_account_id ?? value.platformAccountId,
    ),
    accountSlot: parseAccountSlot(value.account_slot ?? value.accountSlot),
    accountLabel: nullableString(value.account_label ?? value.accountLabel),
  };
}

export function parsePlatformCounts(value: unknown): PlatformItemCounts {
  if (!isRecord(value)) {
    return { total: 0, instagram: 0, x: 0, youtube: 0, pinterest: 0, tiktok: 0 };
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    total: num(value.total),
    instagram: num(value.instagram),
    x: num(value.x),
    youtube: num(value.youtube),
    pinterest: num(value.pinterest),
    tiktok: num(value.tiktok),
  };
}

export function parseAllSavesPage(value: unknown): AllSavesPage {
  if (!isRecord(value) || !Array.isArray(value.items) || !isRecord(value.pagination)) {
    throw new Error("The All Saves response was invalid.");
  }
  const pagination = value.pagination;
  const items = value.items.map((entry) => parseLibraryItem(entry));
  const page = typeof pagination.page === "number" ? pagination.page : 1;
  const perPage =
    typeof pagination.per_page === "number" ? pagination.per_page : items.length;
  const totalItems =
    typeof pagination.total_items === "number"
      ? pagination.total_items
      : items.length;
  const totalPages =
    typeof pagination.total_pages === "number" ? pagination.total_pages : 1;

  return {
    items,
    counts: parsePlatformCounts(value.counts),
    page,
    perPage,
    totalItems,
    totalPages,
    hasMore:
      typeof pagination.has_more === "boolean"
        ? pagination.has_more
        : page < totalPages,
    aiSearchEnabled: Boolean(value.ai_search_enabled),
  };
}

export function parseAiSearchResult(value: unknown): AiSearchResult {
  if (!isRecord(value) || !Array.isArray(value.matches)) {
    throw new Error("The AI search response was invalid.");
  }
  const matches: AiSearchMatch[] = [];
  for (const entry of value.matches) {
    if (!isRecord(entry)) continue;
    matches.push({
      item: parseLibraryItem(entry.item),
      reason: nullableString(entry.reason) ?? "",
    });
  }
  return {
    query: nullableString(value.query) ?? "",
    answer: nullableString(value.answer) ?? "",
    matches,
    counts: parsePlatformCounts(value.counts),
    searchedCount:
      typeof value.searched_count === "number" ? value.searched_count : 0,
    totalCount: typeof value.total_count === "number" ? value.total_count : 0,
    model: nullableString(value.model) ?? "",
  };
}

export function parseXConnectionStatus(value: unknown): XConnectionStatus {
  if (!isRecord(value)) {
    throw new Error("The X connection status response was invalid.");
  }
  return {
    configured: Boolean(value.configured),
    connected: Boolean(value.connected),
    status: nullableString(value.status),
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
    accountId: nullableString(value.account_id ?? value.accountId),
    accountSlot: parseAccountSlot(value.account_slot ?? value.accountSlot),
    accountLabel: nullableString(value.account_label ?? value.accountLabel),
  };
}

export function parseXSyncResult(value: unknown): XSyncResult {
  if (!isRecord(value)) {
    throw new Error("The X sync response was invalid.");
  }
  return {
    batchId: requiredString(value.batch_id, "batch_id"),
    status: nullableString(value.status) ?? "completed",
    fetchedItems:
      typeof value.fetched_items === "number" ? value.fetched_items : 0,
    newItems: typeof value.new_items === "number" ? value.new_items : 0,
    importedCollections:
      typeof value.imported_collections === "number"
        ? value.imported_collections
        : 0,
  };
}

export function parseAccountOverview(value: unknown): AccountOverview {
  if (!isRecord(value) || !isRecord(value.stats)) {
    throw new Error("The account overview response was invalid.");
  }
  const s = value.stats;
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? v : 0;
  const rawAccounts =
    value.platform_accounts !== undefined
      ? value.platform_accounts
      : value.platformAccounts;
  const platformAccounts =
    rawAccounts === undefined || rawAccounts === null
      ? []
      : parsePlatformAccountList(rawAccounts);

  return {
    user: parseAuthUser(value.user),
    hasPassword: Boolean(value.has_password),
    stats: {
      instagramItems: num(s.instagram_items),
      instagramCollections: num(s.instagram_collections),
      xItems: num(s.x_items),
      xCollections: num(s.x_collections),
      youtubeItems: num(s.youtube_items),
      youtubeCollections: num(s.youtube_collections),
      pinterestItems: num(s.pinterest_items),
      pinterestCollections: num(s.pinterest_collections),
      tiktokItems: num(s.tiktok_items),
      tiktokCollections: num(s.tiktok_collections),
      xConnected: Boolean(s.x_connected),
      xUsername: nullableString(s.x_username),
    },
    platformAccounts,
  };
}

export function parseDeleteCollectionResult(
  value: unknown,
): DeleteCollectionResult {
  if (!isRecord(value)) {
    throw new Error("The delete-collection response was invalid.");
  }
  return {
    deletedCollectionId: requiredString(
      value.deleted_collection_id,
      "deleted_collection_id",
    ),
    returnedToOtherCount:
      typeof value.returned_to_other_count === "number"
        ? value.returned_to_other_count
        : 0,
  };
}

export function parseCollectionItemsPage(
  value: unknown,
  platform: LibraryPlatform,
  collectionRef?: AllSavesCollectionRef,
): CollectionItemsPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    !isRecord(value.pagination)
  ) {
    throw new Error("The collection items response was invalid.");
  }
  const pagination = value.pagination;
  const items = value.items.map((entry) => {
    const parsed = parseLibraryItem(entry, platform);
    if (parsed.collections.length === 0 && collectionRef) {
      return { ...parsed, collections: [collectionRef] };
    }
    return parsed;
  });
  const page = typeof pagination.page === "number" ? pagination.page : 1;
  const perPage =
    typeof pagination.per_page === "number"
      ? pagination.per_page
      : items.length;
  const totalItems =
    typeof pagination.total_items === "number"
      ? pagination.total_items
      : items.length;
  const totalPages =
    typeof pagination.total_pages === "number" ? pagination.total_pages : 1;

  return {
    items,
    page,
    perPage,
    totalItems,
    totalPages,
    hasMore:
      typeof pagination.has_more === "boolean"
        ? pagination.has_more
        : page < totalPages,
  };
}

export function parseManualImportStatus(value: unknown): ManualImportStatus {
  if (!isRecord(value)) {
    throw new Error("The manual import status response was invalid.");
  }
  return {
    platform: parsePlatform(value.platform),
    hasImport: Boolean(value.has_import),
    lastBatchId: nullableString(value.last_batch_id),
    lastImportedAt: nullableString(value.last_imported_at),
    importedItems: nullableNumber(value.imported_items),
    importedCollections: nullableNumber(value.imported_collections),
    totalSavedItems:
      typeof value.total_saved_items === "number" ? value.total_saved_items : 0,
    accountId: nullableString(value.account_id ?? value.accountId),
  };
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function normalizedEnumToken(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function parseBillingPlan(value: unknown, isProFallback: boolean): BillingPlan {
  const normalized = normalizedEnumToken(value);
  if (normalized === "pro" || normalized === "free") {
    return normalized;
  }
  return isProFallback ? "pro" : "free";
}

function parseBillingProvider(value: unknown): BillingProvider {
  const normalized = normalizedEnumToken(value);
  if (
    normalized === "polar" ||
    normalized === "apple" ||
    normalized === "google" ||
    normalized === "early_adopter"
  ) {
    return normalized;
  }
  return "polar";
}

function parseSubscriptionStatus(value: unknown): SubscriptionStatus {
  const normalized = normalizedEnumToken(value);
  if (
    normalized === "active" ||
    normalized === "trialing" ||
    normalized === "past_due" ||
    normalized === "canceled" ||
    normalized === "expired"
  ) {
    return normalized;
  }
  return "expired";
}

function parseManagementPlatform(
  value: unknown,
  provider: BillingProvider,
): ManagementPlatform {
  const normalized = normalizedEnumToken(value);
  if (
    normalized === "web" ||
    normalized === "ios" ||
    normalized === "android" ||
    normalized === "early_adopter"
  ) {
    return normalized;
  }
  switch (provider) {
    case "apple":
      return "ios";
    case "google":
      return "android";
    case "early_adopter":
      return "early_adopter";
    default:
      return "web";
  }
}

function parseDiscountPercent(value: unknown): number | null {
  const parsed = nullableNumber(value);
  if (parsed === null || parsed < 0 || parsed > 100) {
    return null;
  }
  return parsed;
}

function parseBillingSubscriptionSummary(
  value: unknown,
): BillingSubscriptionSummary | null {
  if (!isRecord(value)) return null;
  const rawId = nullableString(value.id);
  const id = rawId?.trim() ?? "";
  if (!id) return null;

  const provider = parseBillingProvider(value.provider);
  const managementPlatform = parseManagementPlatform(
    value.management_platform ?? value.managementPlatform,
    provider,
  );

  return {
    id,
    provider,
    status: parseSubscriptionStatus(value.status),
    currentPeriodStart: nullableString(
      value.current_period_start ?? value.currentPeriodStart,
    ),
    currentPeriodEnd: nullableString(
      value.current_period_end ?? value.currentPeriodEnd,
    ),
    cancelAtPeriodEnd: Boolean(
      value.cancel_at_period_end ?? value.cancelAtPeriodEnd,
    ),
    discountPercent: parseDiscountPercent(
      value.discount_percent ?? value.discountPercent,
    ),
    discountEndsAt: nullableString(
      value.discount_ends_at ?? value.discountEndsAt,
    ),
    managedExternally: Boolean(
      value.managed_externally ?? value.managedExternally,
    ),
    managementPlatform,
  };
}

function parseBillingEntitlements(
  value: unknown,
  isPro: boolean,
): BillingEntitlements {
  if (!isRecord(value)) {
    throw new Error("The billing status response is missing entitlements.");
  }

  const aiSearchLimit = nonNegativeNumber(
    value.ai_search_limit ?? value.aiSearchLimit,
    isPro ? 200 : 10,
  );
  const aiSearchUsed = nonNegativeNumber(
    value.ai_search_used ?? value.aiSearchUsed,
    0,
  );
  const aiSearchRemaining = nonNegativeNumber(
    value.ai_search_remaining ?? value.aiSearchRemaining,
    Math.max(0, aiSearchLimit - aiSearchUsed),
  );
  const rawCollectionsLimit =
    value.manual_collections_limit !== undefined
      ? value.manual_collections_limit
      : value.manualCollectionsLimit;
  // Explicit `null` denotes unlimited collections; omitted/malformed values fall back
  // to the plan's baseline cap so a partial Free payload never unlocks unlimited access.
  const manualCollectionsLimit =
    rawCollectionsLimit === null
      ? null
      : typeof rawCollectionsLimit === "number" &&
          Number.isFinite(rawCollectionsLimit) &&
          rawCollectionsLimit >= 0
        ? rawCollectionsLimit
        : isPro
          ? null
          : 5;

  return {
    aiSearchLimit,
    aiSearchUsed,
    aiSearchRemaining,
    aiSearchResetsAt:
      nullableString(value.ai_search_resets_at ?? value.aiSearchResetsAt) ?? "",
    manualCollectionsLimit,
    manualCollectionsUsed: nonNegativeNumber(
      value.manual_collections_used ?? value.manualCollectionsUsed,
      0,
    ),
    mobileShareEnabled: Boolean(
      value.mobile_share_enabled ?? value.mobileShareEnabled,
    ),
    mcpEnabled: Boolean(value.mcp_enabled ?? value.mcpEnabled),
    xOauthEnabled:
      typeof value.x_oauth_enabled === "boolean"
        ? value.x_oauth_enabled
        : typeof value.xOauthEnabled === "boolean"
          ? value.xOauthEnabled
          : true,
    multiAccountEnabled: Boolean(
      value.multi_account_enabled ?? value.multiAccountEnabled,
    ),
  };
}

function parseBillingProviderAvailability(
  value: unknown,
): BillingProviderAvailability {
  if (!isRecord(value)) {
    return {
      webCheckoutEnabled: false,
      webPortalEnabled: false,
      mobileIapEnabled: false,
    };
  }
  return {
    webCheckoutEnabled: Boolean(
      value.web_checkout_enabled ?? value.webCheckoutEnabled,
    ),
    webPortalEnabled: Boolean(
      value.web_portal_enabled ?? value.webPortalEnabled,
    ),
    mobileIapEnabled: Boolean(
      value.mobile_iap_enabled ?? value.mobileIapEnabled,
    ),
  };
}

/**
 * Defensively parses `GET /api/v1/billing/status` and `POST /api/v1/billing/sync`
 * responses into a strongly typed `BillingStatus` object.
 */
export function parseBillingStatus(value: unknown): BillingStatus {
  if (!isRecord(value)) {
    throw new Error("The billing status response was invalid.");
  }

  const explicitIsPro =
    typeof value.is_pro === "boolean"
      ? value.is_pro
      : typeof value.isPro === "boolean"
        ? value.isPro
        : null;
  const plan = parseBillingPlan(
    value.plan,
    explicitIsPro ?? normalizedEnumToken(value.plan) === "pro",
  );
  const isPro = explicitIsPro ?? plan === "pro";
  const currency = nullableString(value.currency)?.trim().toUpperCase() || "USD";

  return {
    plan,
    isPro,
    priceMonthlyCents: nonNegativeNumber(
      value.price_monthly_cents ?? value.priceMonthlyCents,
      900,
    ),
    currency,
    subscription: parseBillingSubscriptionSummary(value.subscription),
    entitlements: parseBillingEntitlements(value.entitlements, isPro),
    providers: parseBillingProviderAvailability(value.providers),
  };
}
