import type {
  AccountScopedRequestOptions,
  AiSearchOptions,
  AiSearchResult,
  AllSavesCollectionRef,
  AllSavesPage,
  CollectionItemsPage,
  DeleteCollectionResult,
  LibraryCollection,
  LibraryPlatform,
  ListItemsParams,
  ManualImportStatus,
  PlatformFilter,
  XConnectionStatus,
  XSyncResult,
} from "@saves-central/core";
import { OTHER_COLLECTION_ID } from "@saves-central/core";
import { apiRequest, savesCentralApi } from "./client";

export const MOBILE_X_REDIRECT_URI = "savescentral://x-callback";

export async function listLibraryItems(
  params: ListItemsParams = {},
): Promise<AllSavesPage> {
  return savesCentralApi.library.listItems(params);
}

export async function aiSearchItems(
  query: string,
  platform?: PlatformFilter,
  signalOrOptions?: AbortSignal | AiSearchOptions,
): Promise<AiSearchResult> {
  return savesCentralApi.library.aiSearch(query, platform, signalOrOptions);
}

export async function listCollections(
  platform: LibraryPlatform,
  optionsOrSignal?: AbortSignal | AccountScopedRequestOptions | string,
): Promise<LibraryCollection[]> {
  return savesCentralApi.collections.list(platform, optionsOrSignal);
}

export async function createCollection(
  platform: LibraryPlatform,
  name: string,
  accountId?: string,
): Promise<LibraryCollection> {
  return savesCentralApi.collections.create(platform, name, accountId);
}

export async function renameCollection(
  platform: LibraryPlatform,
  collectionId: string,
  name: string,
  accountId?: string,
): Promise<LibraryCollection> {
  return savesCentralApi.collections.rename(
    platform,
    collectionId,
    name,
    accountId,
  );
}

export async function deleteCollection(
  platform: LibraryPlatform,
  collectionId: string,
  accountId?: string,
): Promise<DeleteCollectionResult> {
  return savesCentralApi.collections.delete(platform, collectionId, accountId);
}

export async function listCollectionItems(
  platform: LibraryPlatform,
  collectionId: string,
  params: {
    page?: number;
    perPage?: number;
    query?: string;
    accountId?: string;
    signal?: AbortSignal;
    collectionRef?: AllSavesCollectionRef;
  } = {},
): Promise<CollectionItemsPage> {
  return savesCentralApi.collections.listItems(platform, collectionId, params);
}

export const getCollectionItems = listCollectionItems;

export async function getManualImportStatus(
  platform: LibraryPlatform,
  optionsOrSignal?: AbortSignal | AccountScopedRequestOptions | string,
): Promise<ManualImportStatus> {
  return savesCentralApi.imports.getStatus(platform, optionsOrSignal);
}

export async function moveItemToCollection(
  platform: LibraryPlatform,
  itemId: string,
  targetCollectionId: string,
  fromCollectionId = OTHER_COLLECTION_ID,
  accountId?: string,
): Promise<void> {
  await savesCentralApi.collections.moveItem(
    platform,
    itemId,
    fromCollectionId,
    targetCollectionId,
    accountId,
  );
}

/** Removes a manually assigned item from a collection, returning it to `Other`. */
export async function removeItemFromCollection(
  platform: LibraryPlatform,
  collectionId: string,
  itemId: string,
  accountId?: string,
): Promise<void> {
  const search = new URLSearchParams({ platform });
  if (accountId) {
    search.set("account_id", accountId);
  }
  await apiRequest(
    `/api/v1/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}?${search.toString()}`,
    { method: "DELETE" },
  );
}

export async function getXConnectionStatus(
  optionsOrAccountId?: AbortSignal | AccountScopedRequestOptions | string,
): Promise<XConnectionStatus> {
  return savesCentralApi.x.getStatus(optionsOrAccountId);
}

export async function startXConnect(
  accountId?: string,
): Promise<{ authorizeUrl: string }> {
  return savesCentralApi.x.startConnect({
    client: "mobile",
    redirectUri: MOBILE_X_REDIRECT_URI,
    accountId,
  });
}

export async function triggerXSync(accountId?: string): Promise<XSyncResult> {
  return savesCentralApi.x.syncNow(accountId);
}

export async function disconnectX(accountId?: string): Promise<void> {
  return savesCentralApi.x.disconnect(accountId);
}
