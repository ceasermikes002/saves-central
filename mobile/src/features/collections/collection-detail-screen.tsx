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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { USE_PREVIEW_DATA, listCollectionItems } from "@/api";
import {
  DisplayModePicker,
  MoveCollectionModal,
  type DisplayModeOption,
} from "@/components/library";
import {
  PlatformIcon,
  SavedPostCard,
  SavedPostCompactRow,
  SavedPostGridTile,
} from "@/components/platforms";
import { Button, EmptyState } from "@/components/ui";
import { useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  platformColors,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import {
  toSavedPost,
  type LibraryCollection,
  type LibraryPlatform,
  type SavedPost,
} from "@/types";

const COLLECTION_PAGE_SIZE = 30;

type DetailDisplayMode = "cards" | "grid" | "compact";

const DETAIL_DISPLAY_OPTIONS: readonly DisplayModeOption<DetailDisplayMode>[] =
  [
    {
      value: "cards",
      label: "Cards",
      description: "Full posts with previews, captions, and embeds",
      icon: "albums-outline",
    },
    {
      value: "grid",
      label: "Grid",
      description: "2-column visual gallery for quick scanning",
      icon: "grid-outline",
    },
    {
      value: "compact",
      label: "List",
      description: "Compact horizontal rows with thumbnails",
      icon: "list-outline",
    },
  ];

function formatSourceLabel(source: LibraryCollection["source"]): string {
  switch (source) {
    case "import":
      return "Imported";
    case "virtual":
      return "Unassigned";
    default:
      return "Manual";
  }
}

export function CollectionDetailScreen({
  collectionId,
  platform,
  accountId,
}: {
  collectionId: string;
  platform?: LibraryPlatform;
  accountId?: string;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const {
    posts,
    getCollectionById,
    getCollectionsForAccount,
    getAccountsForPlatform,
    registerPosts,
    movePostToCollection,
  } = useLibrary();
  const collection = getCollectionById(collectionId, platform, accountId);
  const effectiveAccountId =
    accountId ?? collection?.platformAccountId ?? undefined;
  const accountCollections = useMemo(
    () =>
      collection
        ? getCollectionsForAccount(collection.platform, effectiveAccountId)
        : [],
    [collection, effectiveAccountId, getCollectionsForAccount],
  );
  const accountBadgeLabel = useMemo(() => {
    if (!collection) return null;
    const accounts = getAccountsForPlatform(collection.platform);
    if (!accounts.some((acc) => acc.slot === "alt")) return null;
    const matched = effectiveAccountId
      ? accounts.find((acc) => acc.id === effectiveAccountId)
      : accounts.find((acc) => acc.slot === "main");
    return matched?.label ?? null;
  }, [collection, effectiveAccountId, getAccountsForPlatform]);

  const [displayMode, setDisplayMode] = useState<DetailDisplayMode>("cards");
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
            accountId: effectiveAccountId,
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
    [collection, effectiveAccountId, registerPosts],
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

  const palette = platformColors[collection.platform];
  const items = USE_PREVIEW_DATA ? previewItems : liveItems;
  const countLabel = USE_PREVIEW_DATA
    ? items.length
    : (totalItems ?? collection.itemCount);
  const isGrid = displayMode === "grid";
  const numColumns = isGrid
    ? layout.gridColumns
    : displayMode === "cards"
      ? layout.cardColumns
      : 1;
  const isMultiColumn = numColumns > 1;
  const multiColItemStyle = isMultiColumn
    ? ({ flex: 1 / numColumns } as const)
    : undefined;
  const frameStyle = centeredFrameStyle(layout.feedMaxWidth);
  const horizontalInsetLeft = Math.max(layout.horizontalPadding, insets.left);
  const horizontalInsetRight = Math.max(layout.horizontalPadding, insets.right);

  return (
    <View style={styles.container}>
      <FlatList
        key={`collection-detail-${displayMode}-${numColumns}`}
        data={items}
        numColumns={numColumns}
        columnWrapperStyle={isMultiColumn ? styles.gridRow : undefined}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          isGrid
            ? styles.gridListContent
            : displayMode === "compact"
              ? styles.compactListContent
              : styles.listContent,
          frameStyle,
          {
            paddingLeft: horizontalInsetLeft,
            paddingRight: horizontalInsetRight,
            paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
          },
        ]}
        showsVerticalScrollIndicator={false}
        windowSize={5}
        maxToRenderPerBatch={isGrid ? 8 : 4}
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
            colors={[colors.ink]}
            progressBackgroundColor={colors.surfaceElevated}
          />
        }
        ListHeaderComponent={
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View
                style={[
                  styles.platformTile,
                  {
                    backgroundColor: palette.bg,
                    borderColor: palette.border,
                  },
                ]}
              >
                <PlatformIcon
                  platform={collection.platform}
                  size={20}
                  color={palette.fg}
                />
              </View>

              <View style={styles.heroCopy}>
                <Text style={styles.title} numberOfLines={2}>
                  {collection.name}
                </Text>
                <View style={styles.heroMetaRow}>
                  <Text style={styles.meta}>
                    {countLabel} {countLabel === 1 ? "save" : "saves"}
                  </Text>
                  <View style={styles.sourcePill}>
                    <Text style={styles.sourcePillText}>
                      {formatSourceLabel(collection.source)}
                    </Text>
                  </View>
                  {accountBadgeLabel ? (
                    <View style={styles.accountPill}>
                      <Text style={styles.accountPillText}>
                        {accountBadgeLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <DisplayModePicker
                value={displayMode}
                options={DETAIL_DISPLAY_OPTIONS}
                onChange={setDisplayMode}
                title="Collection display"
              />
            </View>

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
        renderItem={({ item, index }) =>
          isGrid ? (
            <View style={multiColItemStyle}>
              <SavedPostGridTile
                post={item}
                onPress={() =>
                  router.push({
                    pathname: "/post/[id]",
                    params: { id: item.id },
                  })
                }
                onMovePress={() => setMovingPost(item)}
              />
            </View>
          ) : displayMode === "compact" ? (
            <SavedPostCompactRow
              post={item}
              onPress={() =>
                router.push({
                  pathname: "/post/[id]",
                  params: { id: item.id },
                })
              }
              onMovePress={() => setMovingPost(item)}
            />
          ) : (
            <View style={multiColItemStyle}>
              <SavedPostCard
                post={item}
                collectionName={collection.name}
                embedActive={
                  viewableIds.size === 0 ? index < 2 : viewableIds.has(item.id)
                }
                onPress={() =>
                  router.push({
                    pathname: "/post/[id]",
                    params: { id: item.id },
                  })
                }
                onMovePress={() => setMovingPost(item)}
              />
            </View>
          )
        }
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
              description={
                collection?.platform === "tiktok" && collection.source === "import"
                  ? "For private TikTok collections, collection names are preserved while their videos import into Other (unlike public collections). Move them here from Other."
                  : "Move items here from All saves or from another collection."
              }
            />
          )
        }
      />

      <MoveCollectionModal
        visible={Boolean(movingPost)}
        post={movingPost}
        collections={accountCollections}
        onClose={() => setMovingPost(null)}
        onSelectCollection={async (targetId) => {
          if (!movingPost) return;
          await movePostToCollection(
            movingPost.id,
            targetId,
            effectiveAccountId,
          );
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
    paddingBottom: spacing.xxl + 8,
    gap: spacing.sm + 2,
  },
  compactListContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl + 8,
    gap: 8,
  },
  gridListContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl + 8,
    gap: 10,
  },
  gridRow: {
    gap: 10,
  },
  gridItemWrap: {
    flex: 1,
    maxWidth: "48.7%",
  },
  heroCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  platformTile: {
    width: 44,
    height: 44,
    borderRadius: 13,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCopy: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: 21,
    lineHeight: 25,
    letterSpacing: -0.45,
    color: colors.ink,
  },
  heroMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  meta: {
    ...typography.caption,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  sourcePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  sourcePillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.inkSecondary,
  },
  accountPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
  },
  accountPillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.accent,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: 12,
    borderCurve: "continuous",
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
