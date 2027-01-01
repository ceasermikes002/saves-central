import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  AccountSlotToggle,
  DisplayModePicker,
  LibrarySearchBar,
  MoveCollectionModal,
  PlatformFilterBar,
  type DisplayModeOption,
} from "@/components/library";
import {
  SavedPostCard,
  SavedPostCompactRow,
  SavedPostGridTile,
  SavedPostSkeletonList,
} from "@/components/platforms";
import { Button, EmptyState, ScreenHeader, UserAvatar } from "@/components/ui";
import { ProUpgradeCard } from "@/features/billing";
import { ProAvatarPip } from "@/features/billing";
import { useAuth, useBilling, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  hitSlop,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import {
  getCollectionKey,
  type AccountSlot,
  type ActivePlatformFilter,
  type SavedPost,
} from "@/types";

type SavesDisplayMode = "cards" | "grid" | "compact";

const SAVES_DISPLAY_OPTIONS: readonly DisplayModeOption<SavesDisplayMode>[] = [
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

interface DisplayRow {
  post: SavedPost;
  aiReason?: string;
}

interface EmptyStateCopy {
  title: string;
  description: string;
  actionLabel: string;
}

function getPlatformEmptyCopy(
  platform: ActivePlatformFilter,
  slot: AccountSlot,
): EmptyStateCopy {
  const isAlt = slot === "alt";
  switch (platform) {
    case "tiktok":
      return {
        title: isAlt
          ? "No Alt TikTok favorites yet"
          : "No TikTok favorites yet",
        description:
          "Import your user_data_tiktok.json export in Sync & Import, or tap + to save a TikTok link.",
        actionLabel: "Import TikTok favorites",
      };
    case "instagram":
      return {
        title: isAlt
          ? "No Alt Instagram saves yet"
          : "No Instagram saves yet",
        description:
          "Import your Instagram JSON export in Sync & Import, or tap + to save an Instagram link.",
        actionLabel: "Import Instagram saves",
      };
    case "youtube":
      return {
        title: isAlt ? "No Alt YouTube saves yet" : "No YouTube saves yet",
        description:
          "Import your Google Takeout playlist CSVs in Sync & Import, or tap + to save a YouTube link.",
        actionLabel: "Import YouTube playlists",
      };
    case "pinterest":
      return {
        title: isAlt ? "No Alt Pinterest pins yet" : "No Pinterest pins yet",
        description:
          "Import your Pinterest pins HTML export in Sync & Import, or tap + to save a Pinterest link.",
        actionLabel: "Import Pinterest pins",
      };
    case "x":
      return {
        title: isAlt ? "No Alt X bookmarks yet" : "No X bookmarks yet",
        description:
          "Connect your X account in Sync & Import to sync bookmarks, or tap + to save an X link.",
        actionLabel: "Connect X bookmarks",
      };
    case "all":
      return {
        title: isAlt ? "No Alt saves yet" : "Your library is empty",
        description: isAlt
          ? "Import an archive, connect an Alt X account, or quick-save links into your Alt account."
          : "Import a platform export, connect X bookmarks, or tap + to quick-save a link.",
        actionLabel: "Go to Sync & Import",
      };
  }
}

export function AllSavesScreen() {
  const router = useRouter();
  const layout = useResponsiveLayout();
  const { user, isPreviewMode } = useAuth();
  const {
    status: billingStatus,
    isPro,
    isEarlyAdopter,
    refreshBilling,
  } = useBilling();
  const {
    posts,
    collections,
    activeAccountSlot,
    hasAnyAltAccount,
    setActiveAccountSlot,
    getAccountsForPlatform,
    refreshing,
    feedLoading,
    feedPlatform,
    feedSlot,
    loadingMore,
    hasMore,
    totalItems,
    aiSearchEnabled,
    libraryError,
    aiResult,
    aiLoading,
    aiError,
    aiErrorCode,
    refreshLibrary,
    queryFeed,
    loadMorePosts,
    runAiSearch,
    clearAiSearch,
    movePostToCollection,
  } = useLibrary();

  const [displayMode, setDisplayMode] = useState<SavesDisplayMode>("cards");
  const [platformFilter, setPlatformFilter] =
    useState<ActivePlatformFilter>("all");
  const [query, setQuery] = useState("");
  const [aiMode, setAiMode] = useState(false);
  const [movingPost, setMovingPost] = useState<SavedPost | null>(null);
  const [viewableIds, setViewableIds] = useState<Set<string>>(() => new Set());
  const didMountQueryRef = useRef(false);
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

  // Debounce server-side keyword search; platform pill switches invoke `queryFeed`
  // synchronously in `handlePlatformChange` so skeletons or cached pages render on frame 1.
  useEffect(() => {
    if (isPreviewMode || aiMode) return;
    if (!didMountQueryRef.current) {
      didMountQueryRef.current = true;
      return;
    }
    const delayMs = query.trim().length > 0 ? 280 : 0;
    const timer = setTimeout(() => {
      queryFeed(platformFilter, query).catch(() => {});
    }, delayMs);
    return () => clearTimeout(timer);
    // Intentionally omit `platformFilter` because pill taps trigger `queryFeed` immediately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPreviewMode, aiMode, query, queryFeed]);

  const handlePlatformChange = (next: ActivePlatformFilter) => {
    const resolved: ActivePlatformFilter =
      next === platformFilter && next !== "all" ? "all" : next;
    if (resolved === platformFilter) return;
    setPlatformFilter(resolved);
    if (!isPreviewMode && !aiMode) {
      queryFeed(resolved, query).catch(() => {});
    }
  };

  const collectionLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const col of collections) {
      map.set(getCollectionKey(col.platform, col.id), col.name);
    }
    return map;
  }, [collections]);

  const slotLabels = useMemo(() => {
    if (platformFilter === "all") {
      return { main: "Main", alt: "Alt" };
    }
    const platformAccounts = getAccountsForPlatform(platformFilter);
    const mainAcc = platformAccounts.find((acc) => acc.slot === "main");
    const altAcc = platformAccounts.find((acc) => acc.slot === "alt");
    return {
      main: mainAcc?.label || "Main",
      alt: altAcc?.label || "Alt",
    };
  }, [platformFilter, getAccountsForPlatform]);

  const showingAiMatches = aiMode && aiResult !== null;
  const showFeedSkeleton =
    !isPreviewMode &&
    !showingAiMatches &&
    !aiMode &&
    (feedLoading ||
      feedPlatform !== platformFilter ||
      feedSlot !== activeAccountSlot ||
      (refreshing && posts.length === 0));

  const displayRows = useMemo<DisplayRow[]>(() => {
    if (showingAiMatches && aiResult) {
      return aiResult.matches
        .filter((match) =>
          platformFilter === "all"
            ? true
            : match.post.platform === platformFilter,
        )
        .map((match) => ({ post: match.post, aiReason: match.reason }));
    }

    if (!isPreviewMode) {
      return posts.map((post) => ({ post }));
    }

    const normalizedQuery = aiMode ? "" : query.trim().toLowerCase();
    return posts
      .filter((post) => {
        if ((post.accountSlot ?? "main") !== activeAccountSlot) {
          return false;
        }
        if (platformFilter !== "all" && post.platform !== platformFilter) {
          return false;
        }
        if (!normalizedQuery) return true;
        const haystack = [
          post.title,
          post.caption,
          post.ownerName,
          post.ownerUsername,
          post.boardName,
          ...post.hashtags,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
      .map((post) => ({ post }));
  }, [
    showingAiMatches,
    aiResult,
    isPreviewMode,
    aiMode,
    query,
    posts,
    platformFilter,
    activeAccountSlot,
  ]);

  const handleToggleAiMode = () => {
    setAiMode((prev) => {
      const next = !prev;
      if (!next) {
        clearAiSearch();
      }
      return next;
    });
  };

  const handleSubmitSearch = () => {
    if (aiMode && query.trim()) {
      runAiSearch(query, platformFilter)
        .then(() => {
          refreshBilling().catch(() => {});
        })
        .catch(() => {});
    }
  };

  const countToShow = showingAiMatches
    ? displayRows.length
    : !isPreviewMode
      ? totalItems
      : displayRows.length;

  const countLabel = showFeedSkeleton
    ? "Loading saves…"
    : `${countToShow} ${countToShow === 1 ? "save" : "saves"}${aiMode ? " in AI search" : ""}`;

  const emptyCopy = getPlatformEmptyCopy(platformFilter, activeAccountSlot);
  const effectiveMode: SavesDisplayMode = showingAiMatches
    ? "cards"
    : displayMode;
  const isGrid = effectiveMode === "grid";
  const numColumns = isGrid
    ? layout.gridColumns
    : effectiveMode === "cards"
      ? layout.cardColumns
      : 1;
  const isMultiColumn = numColumns > 1;
  const multiColItemStyle = isMultiColumn
    ? ({ flex: 1 / numColumns } as const)
    : undefined;
  const frameStyle = centeredFrameStyle(layout.feedMaxWidth);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={frameStyle}>
        <ScreenHeader
          title="All saves"
          right={
            <View style={styles.headerRight}>
              {isPreviewMode ? (
                <View style={styles.previewPill}>
                  <Text style={styles.previewPillText}>Preview</Text>
                </View>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Quick save link"
                hitSlop={hitSlop}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  router.push("/share" as never);
                }}
                style={({ pressed }) => [
                  styles.quickSaveBtn,
                  pressed && styles.quickSaveBtnPressed,
                ]}
              >
                <Ionicons name="add" size={20} color={colors.ink} />
              </Pressable>

              {user ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    isPro
                      ? "Open profile settings (Pro member)"
                      : "Open profile settings"
                  }
                  onPress={() => router.push("/(tabs)/settings")}
                  style={styles.headerAvatarWrap}
                >
                  <UserAvatar user={user} size={34} />
                  {isPro ? (
                    <ProAvatarPip
                      earlyAdopter={isEarlyAdopter}
                      style={styles.headerAvatarPip}
                    />
                  ) : null}
                </Pressable>
              ) : null}
            </View>
          }
        />

        <LibrarySearchBar
          value={query}
          onChangeText={(next) => {
            setQuery(next);
            if (!next.trim() && aiResult) {
              clearAiSearch();
            }
          }}
          aiMode={aiMode}
          aiDisabled={!aiSearchEnabled}
          onToggleAiMode={handleToggleAiMode}
          onSubmit={handleSubmitSearch}
        />

        {aiMode && query.trim().length > 0 ? (
          <View style={styles.aiActionBar}>
            <Button
              label={aiLoading ? "Searching library…" : "Ask AI"}
              variant="accent"
              size="sm"
              loading={aiLoading}
              icon={<Ionicons name="sparkles" size={14} color={colors.ink} />}
              onPress={handleSubmitSearch}
              style={styles.aiActionBtn}
            />
            {aiResult ? (
              <Button
                label="Clear"
                variant="secondary"
                size="sm"
                onPress={() => {
                  setQuery("");
                  clearAiSearch();
                }}
              />
            ) : null}
          </View>
        ) : null}

        {aiMode && billingStatus ? (
          <View style={styles.aiQuotaRow}>
            <Ionicons name="sparkles-outline" size={12} color={colors.muted} />
            <Text style={styles.aiQuotaText}>
              {billingStatus.entitlements.aiSearchRemaining} of{" "}
              {billingStatus.entitlements.aiSearchLimit} AI searches left this
              month
            </Text>
          </View>
        ) : null}

        {hasAnyAltAccount ? (
          <View style={styles.accountToggleRow}>
            <AccountSlotToggle
              value={activeAccountSlot}
              onChange={setActiveAccountSlot}
              mainLabel={slotLabels.main}
              altLabel={slotLabels.alt}
              compact
            />
          </View>
        ) : null}

        <PlatformFilterBar
          value={platformFilter}
          onChange={handlePlatformChange}
        />

        <View style={styles.utilityBar}>
          <Text style={styles.utilityCount}>{countLabel}</Text>
          <DisplayModePicker
            value={displayMode}
            options={SAVES_DISPLAY_OPTIONS}
            onChange={setDisplayMode}
            title="Saves display"
          />
        </View>
      </View>

      <FlatList
        key={`all-saves-${effectiveMode}-${numColumns}`}
        data={showFeedSkeleton ? [] : displayRows}
        numColumns={numColumns}
        columnWrapperStyle={isMultiColumn ? styles.gridRow : undefined}
        keyExtractor={(row) => row.post.id}
        contentContainerStyle={[
          isGrid
            ? styles.gridListContent
            : effectiveMode === "compact"
              ? styles.compactListContent
              : styles.listContent,
          frameStyle,
          { paddingHorizontal: layout.horizontalPadding },
        ]}
        showsVerticalScrollIndicator={false}
        windowSize={5}
        maxToRenderPerBatch={isGrid ? 8 : 4}
        viewabilityConfig={viewabilityConfigRef.current}
        onViewableItemsChanged={onViewableItemsChangedRef.current}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!showingAiMatches && hasMore) {
            loadMorePosts().catch(() => {});
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refreshLibrary}
            tintColor={colors.ink}
            colors={[colors.ink]}
            progressBackgroundColor={colors.surfaceElevated}
          />
        }
        ListHeaderComponent={
          libraryError || aiError || (showingAiMatches && aiResult) ? (
            <View style={styles.bannerStack}>
              {libraryError ? (
                <View style={styles.errorBanner}>
                  <Text style={styles.errorText}>{libraryError}</Text>
                  <Button
                    label="Retry"
                    variant="secondary"
                    size="sm"
                    onPress={() => refreshLibrary().catch(() => {})}
                  />
                </View>
              ) : null}

              {aiError ? (
                aiErrorCode === "ai_search_limit_reached" ? (
                  <ProUpgradeCard
                    compact
                    feature="ai_search"
                    priceMonthlyCents={billingStatus?.priceMonthlyCents}
                    currency={billingStatus?.currency}
                    secondaryLabel="Dismiss"
                    onSecondaryPress={clearAiSearch}
                  />
                ) : (
                  <View style={styles.errorBanner}>
                    <Text style={styles.errorText}>{aiError}</Text>
                    <Button
                      label="Retry"
                      variant="secondary"
                      size="sm"
                      onPress={handleSubmitSearch}
                    />
                  </View>
                )
              ) : null}

              {showingAiMatches && aiResult ? (
                <View style={styles.aiAnswerCard}>
                  <View style={styles.aiAnswerHead}>
                    <Ionicons name="sparkles" size={15} color={colors.ink} />
                    <Text style={styles.aiAnswerHeading}>AI summary</Text>
                  </View>
                  <Text style={styles.aiAnswerBody}>{aiResult.answer}</Text>
                </View>
              ) : null}
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const firstCollectionId = item.post.collectionIds[0];
          const collectionName = firstCollectionId
            ? collectionLookup.get(
                getCollectionKey(item.post.platform, firstCollectionId),
              )
            : null;

          if (isGrid) {
            return (
              <View style={multiColItemStyle}>
                <SavedPostGridTile
                  post={item.post}
                  collectionName={collectionName}
                  onPress={() =>
                    router.push({
                      pathname: "/post/[id]",
                      params: { id: item.post.id },
                    })
                  }
                  onMovePress={() => setMovingPost(item.post)}
                />
              </View>
            );
          }

          if (effectiveMode === "compact") {
            return (
              <SavedPostCompactRow
                post={item.post}
                collectionName={collectionName}
                onPress={() =>
                  router.push({
                    pathname: "/post/[id]",
                    params: { id: item.post.id },
                  })
                }
                onMovePress={() => setMovingPost(item.post)}
              />
            );
          }

          const embedActive =
            viewableIds.size === 0 ? index < 2 : viewableIds.has(item.post.id);
          return (
            <View style={[styles.rowWrap, multiColItemStyle]}>
              {item.aiReason ? (
                <View style={styles.aiReasonBar}>
                  <Ionicons
                    name="sparkles-outline"
                    size={13}
                    color={colors.ink}
                  />
                  <Text style={styles.aiReasonText}>{item.aiReason}</Text>
                </View>
              ) : null}
              <SavedPostCard
                post={item.post}
                collectionName={collectionName}
                embedActive={embedActive}
                onPress={() =>
                  router.push({
                    pathname: "/post/[id]",
                    params: { id: item.post.id },
                  })
                }
                onMovePress={() => setMovingPost(item.post)}
              />
            </View>
          );
        }}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator color={colors.ink} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          showFeedSkeleton || aiLoading ? (
            <SavedPostSkeletonList count={4} />
          ) : (
            <EmptyState
              icon={aiMode ? "sparkles-outline" : "bookmark-outline"}
              title={query ? "No matching saves" : emptyCopy.title}
              description={
                query
                  ? "Try another keyword or switch platforms to broaden your search."
                  : emptyCopy.description
              }
              actionLabel={query ? "Clear search" : emptyCopy.actionLabel}
              onAction={() => {
                if (query) {
                  setQuery("");
                  clearAiSearch();
                } else {
                  router.push("/(tabs)/sync");
                }
              }}
            />
          )
        }
      />

      <MoveCollectionModal
        visible={Boolean(movingPost)}
        post={movingPost}
        collections={collections}
        onClose={() => setMovingPost(null)}
        onSelectCollection={async (collectionId) => {
          if (!movingPost) return;
          await movePostToCollection(movingPost.id, collectionId);
          setMovingPost(null);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  quickSaveBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.ink,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  quickSaveBtnPressed: {
    backgroundColor: colors.accentPressed,
  },
  aiActionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  aiActionBtn: {
    flex: 1,
  },
  aiQuotaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  aiQuotaText: {
    ...typography.micro,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  accountToggleRow: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs + 2,
  },
  utilityBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs + 2,
  },
  utilityCount: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  listContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 2,
    paddingBottom: spacing.xxl + 8,
    gap: spacing.sm + 2,
  },
  compactListContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 2,
    paddingBottom: spacing.xxl + 8,
    gap: 8,
  },
  gridListContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 2,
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
  bannerStack: {
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: 14,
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
  aiAnswerCard: {
    padding: spacing.md,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.ink,
    backgroundColor: colors.accentTint,
    gap: 6,
  },
  aiAnswerHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  aiAnswerHeading: {
    ...typography.label,
    color: colors.ink,
  },
  aiAnswerBody: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  rowWrap: {
    gap: 6,
  },
  aiReasonBar: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: colors.accentTint,
  },
  aiReasonText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.ink,
    flex: 1,
  },
  footerLoader: {
    paddingVertical: spacing.lg,
    alignItems: "center",
  },
  previewPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  previewPillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.ink,
  },
  headerAvatarWrap: {
    position: "relative",
  },
  headerAvatarPip: {
    position: "absolute",
    right: -3,
    bottom: -2,
  },
});
