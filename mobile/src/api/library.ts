import type {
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
  signal?: AbortSignal,
): Promise<AiSearchResult> {
  return savesCentralApi.library.aiSearch(query, platform, signal);
}

export async function listCollections(
  platform: LibraryPlatform,
  signal?: AbortSignal,
): Promise<LibraryCollection[]> {
  return savesCentralApi.collections.list(platform, signal);
}

export async function createCollection(
  platform: LibraryPlatform,
  name: string,
): Promise<LibraryCollection> {
  return savesCentralApi.collections.create(platform, name);
}

export async function renameCollection(
  platform: LibraryPlatform,
  collectionId: string,
  name: string,
): Promise<LibraryCollection> {
  return savesCentralApi.collections.rename(platform, collectionId, name);
}

export async function deleteCollection(
  platform: LibraryPlatform,
  collectionId: string,
): Promise<DeleteCollectionResult> {
  return savesCentralApi.collections.delete(platform, collectionId);
}

export async function listCollectionItems(
  platform: LibraryPlatform,
  collectionId: string,
  params: {
    page?: number;
    perPage?: number;
    query?: string;
    signal?: AbortSignal;
    collectionRef?: AllSavesCollectionRef;
  } = {},
): Promise<CollectionItemsPage> {
  return savesCentralApi.collections.listItems(platform, collectionId, params);
}

export async function getManualImportStatus(
  platform: LibraryPlatform,
  signal?: AbortSignal,
): Promise<ManualImportStatus> {
  return savesCentralApi.imports.getStatus(platform, signal);
}

export async function moveItemToCollection(
  platform: LibraryPlatform,
  itemId: string,
  targetCollectionId: string,
  fromCollectionId = OTHER_COLLECTION_ID,
): Promise<void> {
  await savesCentralApi.collections.moveItem(
    platform,
    itemId,
    fromCollectionId,
    targetCollectionId,
  );
}

/** Removes a manually assigned item from a collection, returning it to `Other`. */
export async function removeItemFromCollection(
  platform: LibraryPlatform,
  collectionId: string,
  itemId: string,
): Promise<void> {
  await apiRequest(
    `/api/v1/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}?platform=${encodeURIComponent(platform)}`,
    { method: "DELETE" },
  );
}

export async function getXConnectionStatus(): Promise<XConnectionStatus> {
  return savesCentralApi.x.getStatus();
}

export async function startXConnect(): Promise<{ authorizeUrl: string }> {
  return savesCentralApi.x.startConnect("mobile", MOBILE_X_REDIRECT_URI);
}

export async function triggerXSync(): Promise<XSyncResult> {
  return savesCentralApi.x.syncNow();
}

export async function disconnectX(): Promise<void> {
  return savesCentralApi.x.disconnect();
}
