export type LibraryPlatform =
  | "instagram"
  | "x"
  | "youtube"
  | "pinterest"
  | "tiktok";

export type AccountSlot = "main" | "alt";

export type CollectionSource = "import" | "manual" | "virtual";

export type MembershipSource = "import" | "manual";

export interface LibraryCollection {
  id: string;
  name: string;
  source: CollectionSource;
  itemCount: number;
  importedItemCount: number;
  manualItemCount: number;
}

export interface LibraryItemBase {
  id: string;
  membership_source: MembershipSource | null;
}

export interface LibraryPage<TItem> {
  items: TItem[];
  page: number;
  totalPages: number;
  totalItems: number;
}

export interface ListItemsOptions {
  source?: MembershipSource | null;
  query?: string;
  accountId?: string | null;
}

export interface PlatformLibraryApi<TItem extends LibraryItemBase> {
  platform: LibraryPlatform;
  listCollections(
    signal?: AbortSignal,
    accountId?: string | null,
  ): Promise<LibraryCollection[]>;
  listItems(
    collectionId: string,
    page: number,
    perPage: number,
    signal?: AbortSignal,
    options?: ListItemsOptions,
  ): Promise<LibraryPage<TItem>>;
}
