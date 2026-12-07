export interface LibraryCollection {
  id: string;
  name: string;
  itemCount?: number;
}

export interface LibraryPage<TItem> {
  items: TItem[];
  page: number;
  totalPages: number;
}

export interface PlatformLibraryApi<TItem> {
  listCollections(signal?: AbortSignal): Promise<LibraryCollection[]>;
  listItems(
    collectionId: string,
    page: number,
    perPage: number,
    signal?: AbortSignal,
  ): Promise<LibraryPage<TItem>>;
}