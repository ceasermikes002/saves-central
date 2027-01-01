/**
 * Shared platform-agnostic domain and API contract types for Saves Central.
 *
 * Mirrors the JSON contracts exposed by the Rust/Axum backend (`backend/src/`).
 * Consumed directly by `mobile/` and kept runtime-dependency-free so `frontend/`
 * can adopt it whenever the workspace root is unified.
 */

export type LibraryPlatform =
  | "instagram"
  | "x"
  | "youtube"
  | "pinterest"
  | "tiktok";

export type PlatformFilter = "all" | LibraryPlatform;

export type AccountSlot = "main" | "alt";

export type CollectionSource = "import" | "manual" | "virtual";
export type MembershipSource = "import" | "manual";

export const OTHER_COLLECTION_ID = "other";

export interface AuthUser {
  id: number;
  email: string;
  name: string | null;
  image: string | null;
  emailVerifiedAt: string | null;
}

export interface MobileAuthResult {
  user: AuthUser;
  token: string | null;
  requiresVerification: boolean;
}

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

export interface LibraryCollection {
  id: string;
  platform: LibraryPlatform;
  name: string;
  source: CollectionSource;
  itemCount: number;
  importedItemCount: number;
  manualItemCount: number;
  platformAccountId?: string | null;
}

export interface AllSavesCollectionRef {
  id: string;
  name: string;
  source: CollectionSource;
}

export interface PostMediaAttachment {
  type: "photo" | "video" | "animated_gif";
  url: string;
  originalUrl: string | null;
  previewImageUrl: string | null;
  altText: string | null;
}

export interface XPublicMetrics {
  likeCount: number | null;
  retweetCount: number | null;
  replyCount: number | null;
  bookmarkCount: number | null;
}

export interface LibraryItem {
  id: string;
  platform: LibraryPlatform;
  externalId: string | null;
  url: string;
  canonicalUrl: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  ownerName: string | null;
  ownerUsername: string | null;
  ownerUrl: string | null;
  savedAt: string | null;
  createdAt: string | null;
  collections: AllSavesCollectionRef[];
  membershipSource: MembershipSource | null;
  media: PostMediaAttachment[];
  metrics: XPublicMetrics | null;
  boardName: string | null;
  isPrivate: boolean;
  alive: boolean;
  isVideo: boolean;
  platformAccountId?: string | null;
  accountSlot?: AccountSlot | null;
  accountLabel?: string | null;
}

export interface CreateLibraryItemResult {
  item: LibraryItem;
  created: boolean;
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
  items: LibraryItem[];
  counts: PlatformItemCounts;
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  hasMore: boolean;
  aiSearchEnabled: boolean;
}

export interface AiSearchMatch {
  item: LibraryItem;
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
}

export interface XConnectionStatus {
  configured: boolean;
  connected: boolean;
  status: string | null;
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
  accountId?: string | null;
  accountSlot?: AccountSlot | null;
  accountLabel?: string | null;
}

export interface XSyncResult {
  batchId: string;
  status: string;
  fetchedItems: number;
  newItems: number;
  importedCollections: number;
}

export interface AccountLibraryStats {
  instagramItems: number;
  instagramCollections: number;
  xItems: number;
  xCollections: number;
  youtubeItems: number;
  youtubeCollections: number;
  pinterestItems: number;
  pinterestCollections: number;
  tiktokItems: number;
  tiktokCollections: number;
  xConnected: boolean;
  xUsername: string | null;
}

export interface AccountOverview {
  user: AuthUser;
  hasPassword: boolean;
  stats: AccountLibraryStats;
  platformAccounts: PlatformAccount[];
}

export interface DeleteCollectionResult {
  deletedCollectionId: string;
  returnedToOtherCount: number;
}

export interface CollectionItemsPage {
  items: LibraryItem[];
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  hasMore: boolean;
}

export interface ManualImportStatus {
  platform: LibraryPlatform;
  hasImport: boolean;
  lastBatchId: string | null;
  lastImportedAt: string | null;
  importedItems: number | null;
  importedCollections: number | null;
  totalSavedItems: number;
  accountId?: string | null;
}

export type BillingPlan = "free" | "pro";

export type BillingProvider = "polar" | "apple" | "google" | "early_adopter";

export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "expired";

export type ManagementPlatform = "web" | "ios" | "android" | "early_adopter";

export type BillingSyncProvider = "polar" | "revenuecat";

export type BillingErrorCode =
  | "pro_required"
  | "ai_search_limit_reached"
  | "manual_collection_limit_reached";

export type BillingFeature =
  | "mobile_share"
  | "ai_search"
  | "manual_collections"
  | "mcp"
  | "multi_account";

export interface BillingSubscriptionSummary {
  id: string;
  provider: BillingProvider;
  status: SubscriptionStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  discountPercent: number | null;
  discountEndsAt: string | null;
  managedExternally: boolean;
  managementPlatform: ManagementPlatform;
}

export interface BillingEntitlements {
  aiSearchLimit: number;
  aiSearchUsed: number;
  aiSearchRemaining: number;
  aiSearchResetsAt: string;
  manualCollectionsLimit: number | null;
  manualCollectionsUsed: number;
  mobileShareEnabled: boolean;
  mcpEnabled: boolean;
  xOauthEnabled: boolean;
  multiAccountEnabled: boolean;
}

export interface BillingProviderAvailability {
  webCheckoutEnabled: boolean;
  webPortalEnabled: boolean;
  mobileIapEnabled: boolean;
}

export interface BillingStatus {
  plan: BillingPlan;
  isPro: boolean;
  priceMonthlyCents: number;
  currency: string;
  subscription: BillingSubscriptionSummary | null;
  entitlements: BillingEntitlements;
  providers: BillingProviderAvailability;
}
