import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { USE_PREVIEW_DATA, listCollectionItems } from "@/api";
import { MoveCollectionModal } from "@/components/library";
import { PlatformBadge, SavedPostCard } from "@/components/platforms";
import { Button, EmptyState } from "@/components/ui";
import { useLibrary } from "@/state";
import { colors, radii, spacing, typography } from "@/theme";
import { toSavedPost, type LibraryPlatform, type SavedPost } from "@/types";

const COLLECTION_PAGE_SIZE = 30;

export function CollectionDetailScreen({
  collectionId,
  platform,
}: {
  collectionId: string;
  platform?: LibraryPlatform;
}) {
  const router = useRouter();
  const {
    posts,
    collections,
    getCollectionById,
    registerPosts,
    movePostToCollection,
  } = useLibrary();
  const collection = getCollectionById(collectionId, platform);
  const [movingPost, setMovingPost] = useState<SavedPost | null>(null);
  const [viewableIds, setViewableIds] = useState<Set<string>>(() => new Set());
  const viewabilityConfigRef = useRef({
    itemVisiblePercentThreshold: 10,
  });
  const onViewableItemsChangedRef = useRef(
    ({
      viewableItems,
    }: {
      viewableItems: Array<{ isViewable: boolean; key: string }>;
    }) => {
      const next = new Set<string>();
      for (const token of viewableItems) {
        if (token.isViewable && token.key) {
          next.add(String(token.key));
        }
      }
      setViewableIds((prev) => {
        if (prev.size === next.size) {
          let same = true;
          for (const id of next) {
            if (!prev.has(id)) {
              same = false;
              break;
            }
          }
          if (same) return prev;
        }
        return next;
      });
    },
  );

  const [liveItems, setLiveItems] = useState<SavedPost[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalItems, setTotalItems] = useState<number | null>(null);
  const [loading, setLoading] = useState(!USE_PREVIEW_DATA);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(
    async (pageNum: number, mode: "initial" | "refresh" | "more") => {
      if (USE_PREVIEW_DATA || !collection) return;
      if (mode === "initial") setLoading(true);
      if (mode === "refresh") setRefreshing(true);
      if (mode === "more") setLoadingMore(true);
      setError(null);
      try {
        const result = await listCollectionItems(
          collection.platform,
          collection.id,
          {
            page: pageNum,
            perPage: COLLECTION_PAGE_SIZE,
            collectionRef: {
              id: collection.id,
              name: collection.name,
              source: collection.source,
            },
          },
        );
        const mapped = result.items.map(toSavedPost);
        registerPosts(mapped);
        setPage(result.page);
        setHasMore(result.hasMore);
        setTotalItems(result.totalItems);
        setLiveItems((prev) => {
          if (pageNum === 1) return mapped;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...mapped.filter((item) => !seen.has(item.id))];
        });
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not load items in this collection.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [collection, registerPosts],
  );

  useEffect(() => {
    if (USE_PREVIEW_DATA || !collection) return;
    loadPage(1, "initial").catch(() => {});
  }, [collection, loadPage]);

  const previewItems = useMemo(
    () =>
      posts.filter(
        (post) =>
          (!collection || post.platform === collection.platform) &&
          post.collectionIds.includes(collectionId),
      ),
    [posts, collection, collectionId],
  );

  if (!collection) {
    return (
      <View style={styles.missing}>
        <EmptyState
          icon="folder-outline"
          title="Collection not found"
          description="It may have been deleted or renamed."
        />
      </View>
    );
  }

  const items = USE_PREVIEW_DATA ? previewItems : liveItems;
  const countLabel = USE_PREVIEW_DATA
    ? items.length
    : (totalItems ?? collection.itemCount);

  return (
    <View style={styles.container}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        windowSize={5}
        maxToRenderPerBatch={4}
        viewabilityConfig={viewabilityConfigRef.current}
        onViewableItemsChanged={onViewableItemsChangedRef.current}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!USE_PREVIEW_DATA && hasMore && !loadingMore && !loading) {
            loadPage(page + 1, "more").catch(() => {});
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadPage(1, "refresh").catch(() => {})}
            tintColor={colors.ink}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <PlatformBadge platform={collection.platform} />
            <Text style={styles.title}>{collection.name}</Text>
            <Text style={styles.meta}>
              {countLabel} {countLabel === 1 ? "save" : "saves"} ·{" "}
              {collection.source}
            </Text>
            {error ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{error}</Text>
                <Button
                  label="Retry"
                  variant="secondary"
                  size="sm"
                  onPress={() => loadPage(1, "initial").catch(() => {})}
                />
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <SavedPostCard
            post={item}
            collectionName={collection.name}
            embedActive={
              viewableIds.size === 0 ? index < 2 : viewableIds.has(item.id)
            }
            onPress={() =>
              router.push({ pathname: "/post/[id]", params: { id: item.id } })
            }
            onMovePress={() => setMovingPost(item)}
          />
        )}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.loader}>
              <ActivityIndicator color={colors.ink} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          loading ? (
            <View style={styles.loader}>
              <ActivityIndicator color={colors.ink} />
            </View>
          ) : (
            <EmptyState
              icon="albums-outline"
              title="No saves in this collection"
              description="Move items here from All saves or from another collection."
            />
          )
        }
      />

      <MoveCollectionModal
        visible={Boolean(movingPost)}
        post={movingPost}
        collections={collections}
        onClose={() => setMovingPost(null)}
        onSelectCollection={async (targetId) => {
          if (!movingPost) return;
          await movePostToCollection(movingPost.id, targetId);
          setMovingPost(null);
          if (!USE_PREVIEW_DATA && targetId !== collection.id) {
            setLiveItems((prev) => prev.filter((p) => p.id !== movingPost.id));
            setTotalItems((prev) =>
              prev !== null ? Math.max(0, prev - 1) : prev,
            );
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  missing: {
    flex: 1,
    padding: spacing.md,
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  listContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  header: {
    gap: 6,
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.screenTitle,
    color: colors.ink,
  },
  meta: {
    ...typography.caption,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    backgroundColor: colors.destructiveTint,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  loader: {
    paddingVertical: spacing.xl,
    alignItems: "center",
  },
});
