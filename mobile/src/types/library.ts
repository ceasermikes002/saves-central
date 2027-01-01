import type {
  AccountSlot,
  CollectionSource,
  DeletePlatformAccountResult,
  LibraryCollection,
  LibraryItem,
  LibraryPlatform,
  MembershipSource,
  PlatformAccount,
  PlatformFilter,
  PostMediaAttachment,
  XConnectionStatus,
  XPublicMetrics,
} from "@saves-central/core";

export type {
  AccountSlot,
  CollectionSource,
  DeletePlatformAccountResult,
  LibraryCollection,
  LibraryPlatform,
  MembershipSource,
  PlatformAccount,
  XConnectionStatus,
  XPublicMetrics,
};

export type ActivePlatformFilter = PlatformFilter;
export type PostMediaItem = PostMediaAttachment;
export type XPostMetrics = XPublicMetrics;

/**
 * Mobile view model for a saved item (extends shared core `LibraryItem` with
 * flat `collectionIds` for fast filtering and move-sheet lookup).
 */
export interface SavedPost extends LibraryItem {
  collectionIds: string[];
}

export interface PlatformMeta {
  id: LibraryPlatform;
  label: string;
  shortLabel: string;
  importMode: "oauth" | "archive" | "soon";
  importHint: string;
}

export const PLATFORMS: readonly PlatformMeta[] = [
  {
    id: "instagram",
    label: "Instagram",
    shortLabel: "IG",
    importMode: "archive",
    importHint: "Import saved_posts.json & saved_collections.json",
  },
  {
    id: "x",
    label: "X",
    shortLabel: "X",
    importMode: "oauth",
    importHint: "OAuth 2.0 PKCE bookmark sync (auto every 14 days)",
  },
  {
    id: "youtube",
    label: "YouTube",
    shortLabel: "YT",
    importMode: "archive",
    importHint: "Import Google Takeout playlists.csv & videos CSVs",
  },
  {
    id: "pinterest",
    label: "Pinterest",
    shortLabel: "Pin",
    importMode: "archive",
    importHint: "Import Pinterest privacy archive pins/*.html",
  },
  {
    id: "tiktok",
    label: "TikTok",
    shortLabel: "TT",
    importMode: "archive",
    importHint: "Import user_data_tiktok.json (Favorite Videos & Collections)",
  },
] as const;

export interface PlatformImportSummary {
  platform: LibraryPlatform;
  accountId?: string | null;
  totalItems: number;
  collectionCount: number;
  lastImportedAt: string | null;
}

export function toSavedPost(item: LibraryItem): SavedPost {
  return {
    ...item,
    collectionIds: item.collections.map((ref) => ref.id),
  };
}

/**
 * Builds a stable, cross-platform unique key for a collection.
 *
 * Collection IDs are only unique within a `(platform, account)` scope (for
 * example, the virtual `"other"` collection exists on every platform account),
 * so cross-platform lists and lookup maps must key by `(platform, accountId?, id)`.
 */
export function getCollectionKey(
  platform: LibraryPlatform,
  collectionId: string,
  accountId?: string | null,
): string {
  return accountId
    ? `${platform}:${accountId}:${collectionId}`
    : `${platform}:${collectionId}`;
}

export function isLibraryPlatform(value: unknown): value is LibraryPlatform {
  return (
    typeof value === "string" &&
    PLATFORMS.some((entry) => entry.id === value)
  );
}
