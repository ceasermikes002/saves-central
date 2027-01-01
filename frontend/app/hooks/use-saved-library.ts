"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  LibraryCollection,
  LibraryItemBase,
  LibraryPage,
  PlatformLibraryApi,
} from "../lib/saved-library-types";

const PAGE_SIZE = 20;

export function useSavedLibrary<TItem extends LibraryItemBase>(
  api: PlatformLibraryApi<TItem>,
  accountId?: string | null,
) {
  const [collections, setCollections] = useState<LibraryCollection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(
    null,
  );
  const [pageData, setPageData] = useState<LibraryPage<TItem> | null>(null);
  const [itemIndex, setItemIndex] = useState(0);
  const [loadingCollections, setLoadingCollections] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const collectionRequestId = useRef(0);
  const itemsRequestId = useRef(0);
  const normalizedAccountId = accountId?.trim() || undefined;

  const loadCollections = useCallback(async () => {
    const requestId = ++collectionRequestId.current;
    itemsRequestId.current += 1;
    setLoadingCollections(true);
    setLoadingItems(false);
    setError(null);
    setCollections([]);
    setSelectedCollectionId(null);
    setPageData(null);
    setItemIndex(0);
    try {
      const result = await api.listCollections(undefined, normalizedAccountId);
      if (requestId !== collectionRequestId.current) return;
      setCollections(result);
      setSelectedCollectionId((current) =>
        current && result.some((collection) => collection.id === current)
          ? current
          : (result[0]?.id ?? null),
      );
    } catch (caught) {
      if (requestId !== collectionRequestId.current) return;
      setCollections([]);
      setSelectedCollectionId(null);
      setPageData(null);
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load collections.",
      );
    } finally {
      if (requestId === collectionRequestId.current) {
        setLoadingCollections(false);
      }
    }
  }, [api, normalizedAccountId]);

  const loadItems = useCallback(
    async (collectionId: string, page: number) => {
      const requestId = ++itemsRequestId.current;
      setLoadingItems(true);
      setError(null);
      setPageData(null);
      setItemIndex(0);
      try {
        const result = await api.listItems(collectionId, page, PAGE_SIZE, undefined, {
          accountId: normalizedAccountId,
        });
        if (requestId !== itemsRequestId.current) return null;
        setPageData(result);
        return result;
      } catch (caught) {
        if (requestId !== itemsRequestId.current) return null;
        setPageData(null);
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not load saved posts.",
        );
        return null;
      } finally {
        if (requestId === itemsRequestId.current) {
          setLoadingItems(false);
        }
      }
    },
    [api, normalizedAccountId],
  );

  useEffect(() => {
    // This starts asynchronous synchronization with the platform API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCollections();
    return () => {
      collectionRequestId.current += 1;
      itemsRequestId.current += 1;
    };
  }, [loadCollections]);

  useEffect(() => {
    if (selectedCollectionId) {
      // Loading is asynchronous and scoped to the currently selected collection.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadItems(selectedCollectionId, 1);
    } else {
      setPageData(null);
    }
  }, [selectedCollectionId, loadItems]);

  const selectCollection = useCallback((collectionId: string) => {
    itemsRequestId.current += 1;
    setSelectedCollectionId(collectionId);
    setPageData(null);
    setItemIndex(0);
    setError(null);
  }, []);

  const navigate = useCallback(
    async (direction: -1 | 1) => {
      if (!selectedCollectionId || !pageData || loadingItems) return;

      const targetIndex = itemIndex + direction;
      if (targetIndex >= 0 && targetIndex < pageData.items.length) {
        setItemIndex(targetIndex);
        return;
      }

      const targetPage = pageData.page + direction;
      if (targetPage < 1 || targetPage > pageData.totalPages) return;
      const nextPage = await loadItems(selectedCollectionId, targetPage);
      if (nextPage) {
        setItemIndex(direction < 0 ? Math.max(0, nextPage.items.length - 1) : 0);
      }
    },
    [itemIndex, loadItems, loadingItems, pageData, selectedCollectionId],
  );

  const currentPageNumber = pageData?.page ?? 1;

  const retry = useCallback(() => {
    if (selectedCollectionId) {
      void loadItems(selectedCollectionId, currentPageNumber);
    } else {
      void loadCollections();
    }
  }, [currentPageNumber, loadCollections, loadItems, selectedCollectionId]);

  const selectedCollection =
    collections.find((collection) => collection.id === selectedCollectionId) ??
    null;

  return {
    collections,
    selectedCollection,
    selectedCollectionId,
    selectCollection,
    pageData,
    itemIndex,
    currentItem: pageData?.items[itemIndex] ?? null,
    loadingCollections,
    loadingItems,
    error,
    retry,
    navigate,
  };
}
