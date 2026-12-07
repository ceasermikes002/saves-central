import {
  ApiRequestError,
  cacheRequest,
  isRecord,
  requestJson,
} from "../saved-library-api";
import type {
  LibraryCollection,
  LibraryPage,
  PlatformLibraryApi,
} from "../saved-library-types";

export interface InstagramSavedPost {
  id: string;
  url: string;
  canonical_url?: string;
  caption: string | null;
  title: string | null;
  hashtags: string[];
  owner_name: string | null;
  owner_username: string | null;
  saved_at: string | null;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The Instagram response is missing a valid ${field}.`);
  }
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return requiredString(value, field);
}

function parseCollection(value: unknown): LibraryCollection {
  if (!isRecord(value)) {
    throw new Error("The Instagram collections response was invalid.");
  }
  if (typeof value.item_count !== "number") {
    throw new Error("The Instagram collection response has an invalid item count.");
  }

  return {
    id: requiredString(value.id, "collection ID"),
    name: requiredString(value.name, "collection name"),
    itemCount: value.item_count,
  };
}

function parsePost(value: unknown): InstagramSavedPost {
  if (!isRecord(value)) {
    throw new Error("The Instagram saved-post response was invalid.");
  }
  if (!Array.isArray(value.hashtags) || !value.hashtags.every((tag) => typeof tag === "string")) {
    throw new Error("The Instagram post response has invalid hashtags.");
  }

  return {
    id: requiredString(value.id, "post ID"),
    url: requiredString(value.url, "post URL"),
    canonical_url: nullableString(value.canonical_url, "canonical URL") ?? undefined,
    caption: nullableString(value.caption, "caption"),
    title: nullableString(value.title, "title"),
    hashtags: value.hashtags,
    owner_name: nullableString(value.owner_name, "owner name"),
    owner_username: nullableString(value.owner_username, "owner username"),
    saved_at: nullableString(value.saved_at, "saved date"),
  };
}

function parseItemsPage(value: unknown): LibraryPage<InstagramSavedPost> {
  if (!isRecord(value) || !Array.isArray(value.items) || !isRecord(value.pagination)) {
    throw new Error("The Instagram saved-post page response was invalid.");
  }

  const { page, total_pages: totalPages } = value.pagination;
  if (
    typeof page !== "number" ||
    typeof totalPages !== "number" ||
    !Number.isInteger(page) ||
    !Number.isInteger(totalPages)
  ) {
    throw new Error("The Instagram saved-post pagination was invalid.");
  }

  return {
    items: value.items.map(parsePost),
    page,
    totalPages,
  };
}

export const instagramLibraryApi: PlatformLibraryApi<InstagramSavedPost> = {
  async listCollections(signal) {
    const load = async () => {
      const data = await requestJson("/api/v1/collections", signal);
      if (!Array.isArray(data)) {
        throw new Error("The Instagram collections response was invalid.");
      }
      return data.map(parseCollection);
    };
    return signal
      ? load()
      : cacheRequest("instagram:collections", load);
  },

  async listItems(collectionId, page, perPage, signal) {
    const query = new URLSearchParams({
      page: String(page),
      per_page: String(perPage),
    });
    const path = `/api/v1/collections/${encodeURIComponent(collectionId)}/items?${query}`;

    const load = async () => {
      try {
        return parseItemsPage(await requestJson(path, signal));
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) {
          throw new Error("This Instagram collection could not be found.");
        }
        if (error instanceof ApiRequestError) {
          throw new Error(`Could not load Instagram posts (${error.status}).`);
        }
        throw error;
      }
    };
    const cacheKey = `instagram:collection:${collectionId}:page:${page}:per-page:${perPage}`;
    return signal ? load() : cacheRequest(cacheKey, load);
  },
};
