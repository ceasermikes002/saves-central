import { buildLoginRedirectPath } from "./auth-redirect";
import {
  ApiRequestError,
  clearApiResponseCache,
  isRecord,
  parseApiErrorDetails,
  type ApiErrorDetails,
} from "./saved-library-api";
import type {
  CollectionSource,
  LibraryCollection,
  LibraryPlatform,
  MembershipSource,
} from "./saved-library-types";

export const OTHER_COLLECTION_ID = "other";

export interface DeleteCollectionResult {
  deletedCollectionId: string;
  returnedToOtherCount: number;
}

export interface MoveItemsResult {
  collectionId: string;
  movedCount: number;
  movedItemIds: string[];
}

export interface UndoItemMoveResult {
  collectionId: string;
  itemId: string;
  undone: boolean;
}

export interface ReassignItemResult {
  itemId: string;
  fromCollectionId: string;
  toCollectionId: string;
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

export function parseLibraryCollectionSummary(
  value: unknown,
  platformLabel: string,
): LibraryCollection {
  if (!isRecord(value) || typeof value.item_count !== "number") {
    throw new Error(`The ${platformLabel} collections response was invalid.`);
  }
  if (typeof value.id !== "string" || typeof value.name !== "string") {
    throw new Error(
      `The ${platformLabel} collection response is missing a valid ID or name.`,
    );
  }
  return {
    id: value.id,
    name: value.name,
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
  };
}

async function readMutationError(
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
    // Ignore non-JSON bodies and fall back to the default message.
  }
  return { message: fallback, details: {} };
}

async function mutateJson(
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
    const { message, details } = await readMutationError(
      response,
      `${fallbackError} (${response.status}).`,
    );
    throw new ApiRequestError(message, response.status, details);
  }

  const data: unknown = await response.json();
  clearApiResponseCache();
  return data;
}

function platformQuery(
  platform: LibraryPlatform,
  accountId?: string | null,
): string {
  const params = new URLSearchParams({ platform });
  if (accountId) {
    params.set("account_id", accountId);
  }
  return `?${params.toString()}`;
}

/** Creates a manual collection for `platform` (scoped to `accountId` if provided) and invalidates the client cache. */
export async function createManualCollection(
  platform: LibraryPlatform,
  name: string,
  accountId?: string | null,
): Promise<LibraryCollection> {
  const body: { name: string; platform: LibraryPlatform; account_id?: string } =
    { name, platform };
  if (accountId) {
    body.account_id = accountId;
  }
  const data = await mutateJson(
    `/api/v1/collections${platformQuery(platform, accountId)}`,
    { method: "POST", body },
    "Could not create collection",
  );
  return parseLibraryCollectionSummary(data, platform);
}

/** Renames an existing manual collection and invalidates the client cache. */
export async function renameManualCollection(
  platform: LibraryPlatform,
  collectionId: string,
  name: string,
  accountId?: string | null,
): Promise<LibraryCollection> {
  const body: { name: string; platform: LibraryPlatform; account_id?: string } =
    { name, platform };
  if (accountId) {
    body.account_id = accountId;
  }
  const data = await mutateJson(
    `/api/v1/collections/${encodeURIComponent(collectionId)}${platformQuery(platform, accountId)}`,
    { method: "PATCH", body },
    "Could not rename collection",
  );
  return parseLibraryCollectionSummary(data, platform);
}

/** Deletes a manual collection; orphaned posts automatically return to Other. */
export async function deleteManualCollection(
  platform: LibraryPlatform,
  collectionId: string,
  accountId?: string | null,
): Promise<DeleteCollectionResult> {
  const data = await mutateJson(
    `/api/v1/collections/${encodeURIComponent(collectionId)}${platformQuery(platform, accountId)}`,
    { method: "DELETE" },
    "Could not delete collection",
  );
  if (
    !isRecord(data) ||
    typeof data.deleted_collection_id !== "string" ||
    typeof data.returned_to_other_count !== "number"
  ) {
    throw new Error("The delete-collection response was invalid.");
  }
  return {
    deletedCollectionId: data.deleted_collection_id,
    returnedToOtherCount: data.returned_to_other_count,
  };
}

/** Moves one or more unassigned ("Other") saved posts into `targetCollectionId`. */
export async function moveUnassignedItems(
  platform: LibraryPlatform,
  targetCollectionId: string,
  itemIds: string[],
  accountId?: string | null,
): Promise<MoveItemsResult> {
  const body: { item_ids: string[]; account_id?: string } = {
    item_ids: itemIds,
  };
  if (accountId) {
    body.account_id = accountId;
  }
  const data = await mutateJson(
    `/api/v1/collections/${encodeURIComponent(targetCollectionId)}/items${platformQuery(platform, accountId)}`,
    { method: "POST", body },
    "Could not move saved post",
  );
  if (
    !isRecord(data) ||
    typeof data.collection_id !== "string" ||
    typeof data.moved_count !== "number" ||
    !Array.isArray(data.moved_item_ids)
  ) {
    throw new Error("The move-items response was invalid.");
  }
  return {
    collectionId: data.collection_id,
    movedCount: data.moved_count,
    movedItemIds: data.moved_item_ids.filter(
      (entry): entry is string => typeof entry === "string",
    ),
  };
}

/** Undoes a manual collection assignment, returning the item to Other. */
export async function undoManualItemMove(
  platform: LibraryPlatform,
  collectionId: string,
  itemId: string,
  accountId?: string | null,
): Promise<UndoItemMoveResult> {
  const data = await mutateJson(
    `/api/v1/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}${platformQuery(platform, accountId)}`,
    { method: "DELETE" },
    "Could not return post to Other",
  );
  if (
    !isRecord(data) ||
    typeof data.collection_id !== "string" ||
    typeof data.item_id !== "string" ||
    typeof data.undone !== "boolean"
  ) {
    throw new Error("The undo-move response was invalid.");
  }
  return {
    collectionId: data.collection_id,
    itemId: data.item_id,
    undone: data.undone,
  };
}

/** Moves a manually-assigned saved post from one collection to another. */
export async function reassignManualItem(
  platform: LibraryPlatform,
  itemId: string,
  fromCollectionId: string,
  toCollectionId: string,
  accountId?: string | null,
): Promise<ReassignItemResult> {
  const body: {
    from_collection_id: string;
    to_collection_id: string;
    account_id?: string;
  } = {
    from_collection_id: fromCollectionId,
    to_collection_id: toCollectionId,
  };
  if (accountId) {
    body.account_id = accountId;
  }
  const data = await mutateJson(
    `/api/v1/items/${encodeURIComponent(itemId)}/move${platformQuery(platform, accountId)}`,
    {
      method: "POST",
      body,
    },
    "Could not move saved post to another collection",
  );
  if (
    !isRecord(data) ||
    typeof data.item_id !== "string" ||
    typeof data.from_collection_id !== "string" ||
    typeof data.to_collection_id !== "string"
  ) {
    throw new Error("The reassign-item response was invalid.");
  }
  return {
    itemId: data.item_id,
    fromCollectionId: data.from_collection_id,
    toCollectionId: data.to_collection_id,
  };
}
