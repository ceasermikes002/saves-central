import React, { useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { getBillingErrorInfo } from "@saves-central/core";
import {
  AccountSlotToggle,
  DisplayModePicker,
  PlatformFilterBar,
  type DisplayModeOption,
} from "@/components/library";
import { PlatformBadge, PlatformIcon } from "@/components/platforms";
import { Button, EmptyState, Input, ScreenHeader } from "@/components/ui";
import { ProUpgradeCard } from "@/features/billing";
import { useBilling, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  hitSlop,
  platformColors,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import {
  PLATFORMS,
  getCollectionKey,
  type ActivePlatformFilter,
  type LibraryCollection,
  type LibraryPlatform,
} from "@/types";

type CollectionViewMode = "grid" | "list" | "cards";

const COLLECTION_DISPLAY_OPTIONS: readonly DisplayModeOption<CollectionViewMode>[] =
  [
    {
      value: "grid",
      label: "Grid",
      description: "2-column visual cover mosaics",
      icon: "grid-outline",
    },
    {
      value: "list",
      label: "Grouped list",
      description: "Compact inset-grouped directory",
      icon: "list-outline",
    },
    {
      value: "cards",
      label: "Cards",
      description: "Spacious individual collection cards",
      icon: "albums-outline",
    },
  ];

function formatCollectionSource(source: LibraryCollection["source"]): string {
  switch (source) {
    case "import":
      return "Imported";
    case "virtual":
      return "Unassigned";
    default:
      return "Manual";
  }
}

/**
 * Curated Collections directory for Saves Central.
 *
 * Defaults to a 2-column visual gallery where each collection renders a live
 * cover mosaic from its saved posts (falling back to a crisp platform-tinted
 * archival plate), with a one-tap toggle into a compact inset-grouped list and
 * bottom-sheet management for creating, renaming, and deleting collections.
 */
export function CollectionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const {
    posts,
    collections,
    activeAccountSlot,
    hasAnyAltAccount,
    setActiveAccountSlot,
    getAccountsForPlatform,
    getAccountBySlot,
    createManualCollection,
    renameManualCollection,
    deleteManualCollection,
  } = useLibrary();
  const { status: billingStatus, refreshBilling } = useBilling();

  const [viewMode, setViewMode] = useState<CollectionViewMode>("grid");
  const [platformFilter, setPlatformFilter] =
    useState<ActivePlatformFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [createPlatform, setCreatePlatform] =
    useState<LibraryPlatform>("instagram");
  const [newName, setNewName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createLimitReached, setCreateLimitReached] = useState(false);

  const [actionCol, setActionCol] = useState<LibraryCollection | null>(null);
  const [renamingCol, setRenamingCol] = useState<LibraryCollection | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState("");

  const visibleCollections = useMemo(
    () =>
      collections.filter((col) =>
        platformFilter === "all" ? true : col.platform === platformFilter,
      ),
    [collections, platformFilter],
  );

  // Build up to 3 preview thumbnails per collection from already-loaded posts.
  const previewMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const post of posts) {
      const firstMedia = post.media[0];
      const uri = firstMedia?.previewImageUrl || firstMedia?.url;
      if (!uri) continue;
      for (const colId of post.collectionIds) {
        const key = getCollectionKey(post.platform, colId);
        const list = map.get(key) ?? [];
        if (list.length < 3 && !list.includes(uri)) {
          list.push(uri);
          map.set(key, list);
        }
      }
    }
    return map;
  }, [posts]);

  const slotLabels = useMemo(() => {
    if (platformFilter === "all") {
      return { main: "Main", alt: "Alt" };
    }
    const accounts = getAccountsForPlatform(platformFilter);
    return {
      main: accounts.find((acc) => acc.slot === "main")?.label || "Main",
      alt: accounts.find((acc) => acc.slot === "alt")?.label || "Alt",
    };
  }, [platformFilter, getAccountsForPlatform]);

  const creatablePlatforms = useMemo(() => {
    if (activeAccountSlot === "main") return PLATFORMS;
    const withAlt = PLATFORMS.filter((entry) =>
      Boolean(getAccountBySlot(entry.id, "alt")),
    );
    return withAlt.length > 0 ? withAlt : PLATFORMS;
  }, [activeAccountSlot, getAccountBySlot]);

  const openCreateSheet = () => {
    Haptics.selectionAsync().catch(() => {});
    const preferredPlatform: LibraryPlatform =
      platformFilter !== "all" &&
      creatablePlatforms.some((entry) => entry.id === platformFilter)
        ? platformFilter
        : (creatablePlatforms[0]?.id ?? "instagram");
    setCreatePlatform(preferredPlatform);
    setNewName("");
    setCreateLimitReached(false);
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    if (submitting || !newName.trim()) return;
    setSubmitting(true);
    setCreateLimitReached(false);
    try {
      const targetAccount = getAccountBySlot(createPlatform, activeAccountSlot);
      await createManualCollection(createPlatform, newName, targetAccount?.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setNewName("");
      setCreateOpen(false);
      refreshBilling().catch(() => {});
    } catch (caught) {
      const billingErr = getBillingErrorInfo(caught);
      if (billingErr?.code === "manual_collection_limit_reached") {
        setCreateLimitReached(true);
        refreshBilling().catch(() => {});
      } else {
        Alert.alert(
          "Could not create collection",
          caught instanceof Error ? caught.message : "Try another name.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRename = async () => {
    if (submitting || !renamingCol || !renameValue.trim()) return;
    setSubmitting(true);
    try {
      await renameManualCollection(
        renamingCol.platform,
        renamingCol.id,
        renameValue,
        renamingCol.platformAccountId ?? undefined,
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setRenamingCol(null);
      setRenameValue("");
    } catch (caught) {
      Alert.alert(
        "Could not rename collection",
        caught instanceof Error ? caught.message : "Try another name.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (col: LibraryCollection) => {
    Alert.alert(
      `Delete "${col.name}"?`,
      "Manual saves in this collection will move back to Other. Imported saves stay untouched.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            deleteManualCollection(
              col.platform,
              col.id,
              col.platformAccountId ?? undefined,
            )
              .then(() => {
                refreshBilling().catch(() => {});
              })
              .catch((caught) => {
                Alert.alert(
                  "Could not delete collection",
                  caught instanceof Error ? caught.message : "Please try again.",
                );
              });
          },
        },
      ],
    );
  };

  const openCollection = (col: LibraryCollection) => {
    router.push({
      pathname: "/collection/[id]",
      params: {
        id: col.id,
        platform: col.platform,
        ...(col.platformAccountId ? { accountId: col.platformAccountId } : {}),
      },
    });
  };

  const totalSavesInView = useMemo(
    () => visibleCollections.reduce((sum, col) => sum + col.itemCount, 0),
    [visibleCollections],
  );
  const frameStyle = centeredFrameStyle(layout.feedMaxWidth);
  const gridCols = layout.collectionGridColumns;
  const gridCardColumnStyle = { flex: 1 / gridCols } as const;
  const modalSheetFrame = centeredFrameStyle(layout.modalMaxWidth);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={frameStyle}>
        <ScreenHeader
          title="Collections"
          right={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create collection"
              hitSlop={hitSlop}
              onPress={openCreateSheet}
              style={({ pressed }) => [
                styles.newBtn,
                pressed && styles.newBtnPressed,
              ]}
            >
              <Ionicons name="add" size={16} color={colors.ink} />
              <Text style={styles.newBtnText}>New</Text>
            </Pressable>
          }
        />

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
          onChange={setPlatformFilter}
          allLabel="All"
        />

        <View style={styles.utilityBar}>
          <Text style={styles.utilityCount}>
            {visibleCollections.length}{" "}
            {visibleCollections.length === 1 ? "collection" : "collections"} (
            {totalSavesInView} saves)
          </Text>
          <DisplayModePicker
            value={viewMode}
            options={COLLECTION_DISPLAY_OPTIONS}
            onChange={setViewMode}
            title="Collections display"
          />
        </View>
      </View>

      {viewMode === "grid" ? (
        <FlatList
          key={`collections-grid-${gridCols}`}
          data={visibleCollections}
          numColumns={gridCols}
          columnWrapperStyle={styles.gridRow}
          keyExtractor={(item) => getCollectionKey(item.platform, item.id)}
          contentContainerStyle={[
            styles.gridContent,
            frameStyle,
            { paddingHorizontal: layout.horizontalPadding },
          ]}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            const key = getCollectionKey(item.platform, item.id);
            const previews = previewMap.get(key) ?? [];
            const palette = platformColors[item.platform];

            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => openCollection(item)}
                style={({ pressed }) => [
                  styles.gridCard,
                  gridCardColumnStyle,
                  pressed && styles.gridCardPressed,
                ]}
              >
                <View
                  style={[
                    styles.coverStage,
                    { backgroundColor: palette.bg },
                  ]}
                >
                  <CollectionCoverMosaic
                    previews={previews}
                    platform={item.platform}
                    isVirtual={item.source === "virtual"}
                  />

                  <View style={styles.coverOverlay}>
                    <View style={styles.coverPlatformPill}>
                      <PlatformIcon
                        platform={item.platform}
                        size={12}
                        color={palette.fg}
                      />
                    </View>
                    <View style={styles.coverCountPill}>
                      <Text style={styles.coverCountText}>
                        {item.itemCount}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.gridFooter}>
                  <View style={styles.gridFooterCopy}>
                    <Text style={styles.gridTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.gridMeta} numberOfLines={1}>
                      {formatCollectionSource(item.source)}
                    </Text>
                  </View>

                  {item.source === "manual" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Options for ${item.name}`}
                      hitSlop={hitSlop}
                      onPress={(event) => {
                        event.stopPropagation();
                        Haptics.selectionAsync().catch(() => {});
                        setActionCol(item);
                      }}
                      style={styles.overflowBtn}
                    >
                      <Ionicons
                        name="ellipsis-horizontal"
                        size={16}
                        color={colors.muted}
                      />
                    </Pressable>
                  ) : null}
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="folder-open-outline"
              title="No collections yet"
              description="Create a manual collection or import from a platform to organize your saves."
              actionLabel="Create collection"
              onAction={openCreateSheet}
            />
          }
        />
      ) : viewMode === "list" ? (
        <ScrollView
          contentContainerStyle={[
            styles.listScrollContent,
            centeredFrameStyle(layout.readingMaxWidth),
            { paddingHorizontal: layout.horizontalPadding },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {visibleCollections.length === 0 ? (
            <EmptyState
              icon="folder-open-outline"
              title="No collections yet"
              description="Create a manual collection or import from a platform to organize your saves."
              actionLabel="Create collection"
              onAction={openCreateSheet}
            />
          ) : (
            <View style={styles.groupedList}>
              {visibleCollections.map((item, index) => {
                const key = getCollectionKey(item.platform, item.id);
                const coverUri = previewMap.get(key)?.[0] ?? null;
                const palette = platformColors[item.platform];
                const isLast = index === visibleCollections.length - 1;

                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    onPress={() => openCollection(item)}
                    style={({ pressed }) => [
                      styles.listRow,
                      pressed && styles.listRowPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.listThumb,
                        {
                          backgroundColor: palette.bg,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      {coverUri ? (
                        <Image
                          source={{ uri: coverUri }}
                          style={styles.thumbImage}
                          contentFit="cover"
                        />
                      ) : (
                        <PlatformIcon
                          platform={item.platform}
                          size={18}
                          color={palette.fg}
                        />
                      )}
                    </View>

                    <View
                      style={[
                        styles.listRowMain,
                        !isLast && styles.listRowDivider,
                      ]}
                    >
                      <View style={styles.listCopy}>
                        <Text style={styles.listName} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.listMeta} numberOfLines={1}>
                          {formatCollectionSource(item.source)}
                        </Text>
                      </View>

                      <View style={styles.listTrailing}>
                        <View style={styles.listCountPill}>
                          <Text style={styles.listCountText}>
                            {item.itemCount}
                          </Text>
                        </View>
                        {item.source === "manual" ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Options for ${item.name}`}
                            hitSlop={hitSlop}
                            onPress={(event) => {
                              event.stopPropagation();
                              Haptics.selectionAsync().catch(() => {});
                              setActionCol(item);
                            }}
                            style={styles.overflowBtn}
                          >
                            <Ionicons
                              name="ellipsis-horizontal"
                              size={16}
                              color={colors.muted}
                            />
                          </Pressable>
                        ) : (
                          <Ionicons
                            name="chevron-forward"
                            size={16}
                            color={colors.mutedSoft}
                          />
                        )}
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      ) : (
        <FlatList
          key={`collections-cards-${layout.cardColumns}`}
          data={visibleCollections}
          numColumns={layout.cardColumns}
          columnWrapperStyle={layout.cardColumns > 1 ? styles.gridRow : undefined}
          keyExtractor={(item) => getCollectionKey(item.platform, item.id)}
          contentContainerStyle={[
            styles.cardListContent,
            frameStyle,
            { paddingHorizontal: layout.horizontalPadding },
          ]}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            const key = getCollectionKey(item.platform, item.id);
            const coverUri = previewMap.get(key)?.[0] ?? null;
            const palette = platformColors[item.platform];

            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => openCollection(item)}
                style={({ pressed }) => [
                  styles.classicCard,
                  layout.cardColumns > 1 && { flex: 1 / layout.cardColumns },
                  pressed && styles.listRowPressed,
                ]}
              >
                <View
                  style={[
                    styles.classicThumb,
                    {
                      backgroundColor: palette.bg,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  {coverUri ? (
                    <Image
                      source={{ uri: coverUri }}
                      style={styles.thumbImage}
                      contentFit="cover"
                    />
                  ) : (
                    <Ionicons
                      name={
                        item.source === "virtual"
                          ? "file-tray-outline"
                          : "folder-outline"
                      }
                      size={20}
                      color={palette.fg}
                    />
                  )}
                </View>

                <View style={styles.classicBody}>
                  <View style={styles.classicTop}>
                    <Text style={styles.listName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <PlatformBadge platform={item.platform} />
                  </View>
                  <Text style={styles.listMeta} numberOfLines={1}>
                    {item.itemCount} {item.itemCount === 1 ? "save" : "saves"} —{" "}
                    {formatCollectionSource(item.source)}
                  </Text>
                </View>

                {item.source === "manual" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Options for ${item.name}`}
                    hitSlop={hitSlop}
                    onPress={(event) => {
                      event.stopPropagation();
                      Haptics.selectionAsync().catch(() => {});
                      setActionCol(item);
                    }}
                    style={styles.overflowBtn}
                  >
                    <Ionicons
                      name="ellipsis-horizontal"
                      size={16}
                      color={colors.muted}
                    />
                  </Pressable>
                ) : (
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={colors.mutedSoft}
                  />
                )}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="folder-open-outline"
              title="No collections yet"
              description="Create a manual collection or import from a platform to organize your saves."
              actionLabel="Create collection"
              onAction={openCreateSheet}
            />
          }
        />
      )}

      {/* Create collection bottom sheet */}
      <Modal
        visible={createOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setCreateOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => setCreateOpen(false)}
          />
          <View
            style={[
              styles.sheet,
              modalSheetFrame,
              { paddingBottom: Math.max(insets.bottom, 16) + 10 },
            ]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>New collection</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={hitSlop}
                onPress={() => setCreateOpen(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={19} color={colors.ink} />
              </Pressable>
            </View>
            <Text style={styles.sheetSubtitle}>
              Manual collections stay preserved across future syncs and archive
              re-imports.
            </Text>

            <View style={styles.platformPickerWrap}>
              <Text style={styles.pickerLabel}>
                Platform
                {hasAnyAltAccount
                  ? ` (${activeAccountSlot === "alt" ? "Alt" : "Main"} account)`
                  : ""}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.platformPickerRow}
              >
                {creatablePlatforms.map((entry) => {
                  const selected = createPlatform === entry.id;
                  return (
                    <Pressable
                      key={entry.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setCreatePlatform(entry.id);
                      }}
                      style={[
                        styles.pickerPill,
                        selected && styles.pickerPillActive,
                      ]}
                    >
                      <PlatformIcon
                        platform={entry.id}
                        size={13}
                        color={
                          selected
                            ? colors.accent
                            : platformColors[entry.id].fg
                        }
                      />
                      <Text
                        style={[
                          styles.pickerPillText,
                          selected && styles.pickerPillTextActive,
                        ]}
                      >
                        {entry.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            <Input
              label="Collection name"
              leftIcon="folder-outline"
              placeholder="e.g. Packaging references"
              value={newName}
              onChangeText={setNewName}
              returnKeyType="done"
              onSubmitEditing={handleCreate}
              autoFocus
            />

            {createLimitReached ? (
              <ProUpgradeCard
                compact
                feature="manual_collections"
                priceMonthlyCents={billingStatus?.priceMonthlyCents}
                currency={billingStatus?.currency}
                ctaLabel="Upgrade to Pro"
                onUpgradePress={() => {
                  setCreateOpen(false);
                  router.push("/settings/billing" as never);
                }}
              />
            ) : null}

            <Button
              label="Create collection"
              variant="primary"
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!newName.trim()}
              trailingIcon={
                <Ionicons
                  name="arrow-forward"
                  size={17}
                  color={colors.accent}
                />
              }
              onPress={handleCreate}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Manual collection actions sheet */}
      <Modal
        visible={Boolean(actionCol)}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setActionCol(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.backdrop}
            onPress={() => setActionCol(null)}
          />
          {actionCol ? (
            <View
              style={[
                styles.sheet,
                modalSheetFrame,
                { paddingBottom: Math.max(insets.bottom, 16) + 10 },
              ]}
            >
              <View style={styles.handle} />
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {actionCol.name}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  hitSlop={hitSlop}
                  onPress={() => setActionCol(null)}
                  style={styles.closeBtn}
                >
                  <Ionicons name="close" size={19} color={colors.ink} />
                </Pressable>
              </View>

              <View style={styles.actionGroup}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const target = actionCol;
                    setActionCol(null);
                    setRenamingCol(target);
                    setRenameValue(target.name);
                  }}
                  style={({ pressed }) => [
                    styles.actionRow,
                    styles.actionRowDivider,
                    pressed && styles.listRowPressed,
                  ]}
                >
                  <Ionicons
                    name="pencil-outline"
                    size={19}
                    color={colors.ink}
                  />
                  <Text style={styles.actionRowText}>Rename collection</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const target = actionCol;
                    setActionCol(null);
                    handleDelete(target);
                  }}
                  style={({ pressed }) => [
                    styles.actionRow,
                    pressed && styles.listRowPressed,
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={19}
                    color={colors.destructive}
                  />
                  <Text style={styles.actionRowDestructive}>
                    Delete collection
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Rename collection bottom sheet */}
      <Modal
        visible={Boolean(renamingCol)}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setRenamingCol(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => setRenamingCol(null)}
          />
          <View
            style={[
              styles.sheet,
              modalSheetFrame,
              { paddingBottom: Math.max(insets.bottom, 16) + 10 },
            ]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Rename collection</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={hitSlop}
                onPress={() => setRenamingCol(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={19} color={colors.ink} />
              </Pressable>
            </View>

            <Input
              label="Collection name"
              leftIcon="folder-outline"
              value={renameValue}
              onChangeText={setRenameValue}
              returnKeyType="done"
              onSubmitEditing={handleRename}
              autoFocus
            />

            <Button
              label="Save changes"
              variant="primary"
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!renameValue.trim()}
              onPress={handleRename}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function CollectionCoverMosaic({
  previews,
  platform,
  isVirtual,
}: {
  previews: string[];
  platform: LibraryPlatform;
  isVirtual: boolean;
}) {
  const palette = platformColors[platform];

  if (previews.length === 0) {
    return (
      <View style={styles.emptyCover}>
        <View
          style={[
            styles.emptyCoverMedallion,
            { borderColor: palette.border },
          ]}
        >
          <Ionicons
            name={isVirtual ? "file-tray-outline" : "folder-outline"}
            size={22}
            color={palette.fg}
          />
        </View>
      </View>
    );
  }

  if (previews.length === 1) {
    return (
      <Image
        source={{ uri: previews[0] }}
        style={styles.mosaicFull}
        contentFit="cover"
        transition={150}
      />
    );
  }

  if (previews.length === 2) {
    return (
      <View style={styles.mosaicSplit}>
        <Image
          source={{ uri: previews[0] }}
          style={styles.mosaicHalf}
          contentFit="cover"
          transition={150}
        />
        <Image
          source={{ uri: previews[1] }}
          style={styles.mosaicHalf}
          contentFit="cover"
          transition={150}
        />
      </View>
    );
  }

  return (
    <View style={styles.mosaicSplit}>
      <Image
        source={{ uri: previews[0] }}
        style={styles.mosaicLead}
        contentFit="cover"
        transition={150}
      />
      <View style={styles.mosaicStack}>
        <Image
          source={{ uri: previews[1] }}
          style={styles.mosaicQuarter}
          contentFit="cover"
          transition={150}
        />
        <Image
          source={{ uri: previews[2] }}
          style={styles.mosaicQuarter}
          contentFit="cover"
          transition={150}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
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
  cardListContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 2,
    paddingBottom: spacing.xxl + 8,
    gap: 10,
  },
  classicCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  classicThumb: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  classicBody: {
    flex: 1,
    gap: 4,
  },
  classicTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.ink,
    backgroundColor: colors.accent,
  },
  newBtnPressed: {
    backgroundColor: colors.accentPressed,
  },
  newBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.ink,
  },
  gridContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 4,
    paddingBottom: spacing.xxl + 8,
    gap: 12,
  },
  gridRow: {
    gap: 12,
  },
  gridCard: {
    flex: 1,
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  gridCardPressed: {
    opacity: 0.92,
    borderColor: colors.lineStrong,
  },
  coverStage: {
    width: "100%",
    aspectRatio: 1.18,
    overflow: "hidden",
  },
  emptyCover: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCoverMedallion: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  mosaicFull: {
    width: "100%",
    height: "100%",
  },
  mosaicSplit: {
    flex: 1,
    flexDirection: "row",
    gap: 2,
  },
  mosaicHalf: {
    flex: 1,
    height: "100%",
  },
  mosaicLead: {
    flex: 1.25,
    height: "100%",
  },
  mosaicStack: {
    flex: 1,
    gap: 2,
  },
  mosaicQuarter: {
    flex: 1,
    width: "100%",
  },
  coverOverlay: {
    position: "absolute",
    top: 8,
    left: 8,
    right: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  coverPlatformPill: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderCurve: "continuous",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: "rgba(5, 4, 6, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  coverCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: "rgba(5, 4, 6, 0.76)",
  },
  coverCountText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.background,
    fontVariant: ["tabular-nums"],
  },
  gridFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  gridFooterCopy: {
    flex: 1,
    gap: 1,
  },
  gridTitle: {
    fontFamily: fonts.semibold,
    fontSize: 14.5,
    color: colors.ink,
    letterSpacing: -0.2,
  },
  gridMeta: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: colors.muted,
  },
  overflowBtn: {
    padding: 4,
  },
  listScrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: 4,
    paddingBottom: spacing.xxl + 8,
  },
  groupedList: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    minHeight: 66,
  },
  listRowPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  listThumb: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    marginRight: spacing.sm,
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
  listRowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
    paddingVertical: 13,
    paddingRight: 14,
  },
  listRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  listCopy: {
    flex: 1,
    gap: 2,
  },
  listName: {
    fontFamily: fonts.semibold,
    fontSize: 15.5,
    color: colors.ink,
    letterSpacing: -0.2,
  },
  listMeta: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.muted,
  },
  listTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  listCountPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  listCountText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  modalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderCurve: "continuous",
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    gap: spacing.md,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: 2,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  sheetTitle: {
    ...typography.sectionTitle,
    fontSize: 19,
    color: colors.ink,
    flex: 1,
  },
  sheetSubtitle: {
    ...typography.caption,
    color: colors.muted,
    marginTop: -spacing.xs,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  platformPickerWrap: {
    gap: 7,
  },
  pickerLabel: {
    ...typography.label,
    color: colors.ink,
  },
  platformPickerRow: {
    gap: 7,
  },
  pickerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  pickerPillActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  pickerPillText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkSecondary,
  },
  pickerPillTextActive: {
    fontFamily: fonts.semibold,
    color: colors.background,
  },
  actionGroup: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: 52,
  },
  actionRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  actionRowText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  actionRowDestructive: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.destructive,
  },
});
