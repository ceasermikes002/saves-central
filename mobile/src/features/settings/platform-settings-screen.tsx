import React, { useEffect, useState } from "react";
import {
  Alert,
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
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlatformAccountBar } from "@/components/library";
import { PlatformBadge } from "@/components/platforms";
import { Button, EmptyState, Input } from "@/components/ui";
import { useBilling, useLibrary } from "@/state";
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
  PLATFORMS,
  type AccountSlot,
  type LibraryPlatform,
} from "@/types";

export function PlatformSettingsScreen({
  platform,
}: {
  platform: LibraryPlatform;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { status: billingStatus } = useBilling();
  const {
    getAccountsForPlatform,
    ensurePlatformAccounts,
    getCollectionsForAccount,
    getImportSummaryForAccount,
    createAltAccount,
    renameAccount,
    deleteAltAccount,
  } = useLibrary();

  const meta = PLATFORMS.find((entry) => entry.id === platform);
  const multiAccountEnabled = Boolean(
    billingStatus?.entitlements.multiAccountEnabled,
  );

  const [activeSlot, setActiveSlot] = useState<AccountSlot>("main");
  const [addingAlt, setAddingAlt] = useState(false);
  const [deletingAlt, setDeletingAlt] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [renaming, setRenaming] = useState(false);

  const accounts = getAccountsForPlatform(platform);
  const altAccount = accounts.find((acc) => acc.slot === "alt");
  const effectiveSlot: AccountSlot =
    activeSlot === "alt" && !altAccount ? "main" : activeSlot;
  const activeAccount = accounts.find((acc) => acc.slot === effectiveSlot);

  // Ensure the platform's Main account record exists so it can be renamed cleanly.
  useEffect(() => {
    if (accounts.length === 0) {
      ensurePlatformAccounts(platform).catch(() => {});
    }
  }, [accounts.length, ensurePlatformAccounts, platform]);

  const accountCollections = getCollectionsForAccount(
    platform,
    activeAccount?.id,
  );
  const importSummary = getImportSummaryForAccount(
    platform,
    activeAccount?.id,
  );
  const statsCount =
    activeAccount?.itemCount ?? importSummary?.totalItems ?? 0;
  const isAltReadOnly = effectiveSlot === "alt" && !multiAccountEnabled;

  const handleAddAlt = () => {
    if (!multiAccountEnabled) {
      router.push("/settings/billing" as never);
      return;
    }
    if (addingAlt) return;
    setAddingAlt(true);
    createAltAccount(platform)
      .then(() => {
        setActiveSlot("alt");
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
      })
      .catch((caught) => {
        Alert.alert(
          "Could not add Alt account",
          caught instanceof Error ? caught.message : "Please try again.",
        );
      })
      .finally(() => {
        setAddingAlt(false);
      });
  };

  const handleOpenRename = () => {
    if (!activeAccount) return;
    Haptics.selectionAsync().catch(() => {});
    setRenameDraft(activeAccount.label);
    setRenameOpen(true);
  };

  const handleSaveRename = async () => {
    if (!activeAccount || renaming) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setRenaming(true);
    try {
      await renameAccount(activeAccount.id, trimmed);
      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});
      setRenameOpen(false);
    } catch (caught) {
      Alert.alert(
        "Could not rename account",
        caught instanceof Error ? caught.message : "Try a different label.",
      );
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteAlt = () => {
    if (!altAccount || deletingAlt) return;
    Haptics.selectionAsync().catch(() => {});
    Alert.alert(
      `Delete "${altAccount.label}"?`,
      `This permanently deletes all ${meta?.label ?? ""} saves, collections, and sync connections in "${altAccount.label}". Your Main account will not be affected.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Alt",
          style: "destructive",
          onPress: () => {
            setDeletingAlt(true);
            deleteAltAccount(altAccount.id)
              .then(() => {
                setActiveSlot("main");
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success,
                ).catch(() => {});
              })
              .catch((caught) => {
                Alert.alert(
                  "Could not delete Alt account",
                  caught instanceof Error
                    ? caught.message
                    : "Please try again.",
                );
              })
              .finally(() => {
                setDeletingAlt(false);
              });
          },
        },
      ],
    );
  };

  if (!meta) {
    return (
      <View style={styles.missing}>
        <EmptyState
          icon="help-circle-outline"
          title="Unknown platform"
          description="Select a supported platform from Settings."
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          centeredFrameStyle(layout.readingMaxWidth),
          {
            paddingLeft: Math.max(layout.horizontalPadding, insets.left),
            paddingRight: Math.max(layout.horizontalPadding, insets.right),
            paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
          },
        ]}
      >
        <View style={styles.summaryCard}>
          <View style={styles.topBadgeRow}>
            <PlatformBadge platform={platform} />
            {activeAccount ? (
              <View style={styles.accountActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${activeAccount.label}`}
                  hitSlop={hitSlop}
                  onPress={handleOpenRename}
                  style={({ pressed }) => [
                    styles.inlineActionBtn,
                    pressed && styles.inlineActionBtnPressed,
                  ]}
                >
                  <Ionicons name="pencil-outline" size={14} color={colors.ink} />
                  <Text style={styles.inlineActionText}>Rename</Text>
                </Pressable>

                {effectiveSlot === "alt" && altAccount ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${altAccount.label}`}
                    hitSlop={hitSlop}
                    disabled={deletingAlt}
                    onPress={handleDeleteAlt}
                    style={({ pressed }) => [
                      styles.inlineDeleteBtn,
                      pressed && styles.inlineDeleteBtnPressed,
                    ]}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={14}
                      color={colors.destructive}
                    />
                    <Text style={styles.inlineDeleteText}>
                      {deletingAlt ? "Deleting…" : "Delete"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>

          <Text style={styles.title}>{meta.label} workspace</Text>
          <Text style={styles.subtitle}>{meta.importHint}</Text>

          <PlatformAccountBar
            accounts={accounts}
            activeSlot={effectiveSlot}
            onSelectSlot={setActiveSlot}
            onAddAlt={handleAddAlt}
            canAddAlt={multiAccountEnabled}
            addingAlt={addingAlt}
          />

          {isAltReadOnly ? (
            <View style={styles.readOnlyBanner}>
              <Ionicons
                name="lock-closed-outline"
                size={15}
                color={colors.ink}
              />
              <View style={styles.readOnlyCopy}>
                <Text style={styles.readOnlyText}>
                  Read-only — renew Saves Central Pro to import or sync new
                  saves into this Alt account. You can still browse, rename, or
                  delete it.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/settings/billing" as never)}
                >
                  <Text style={styles.readOnlyLink}>View Pro plan →</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{statsCount}</Text>
              <Text style={styles.statLabel}>Saved posts</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{accountCollections.length}</Text>
              <Text style={styles.statLabel}>Collections</Text>
            </View>
          </View>

          <Button
            label="Open Sync & Import"
            variant="accent"
            onPress={() => router.push("/(tabs)/sync")}
          />
        </View>

        <Text style={styles.sectionTitle}>
          Collections
          {altAccount && activeAccount ? ` · ${activeAccount.label}` : ""}
        </Text>
        {accountCollections.length === 0 ? (
          <EmptyState
            icon="folder-outline"
            title={`No ${meta.label} collections`}
            description="Import or create a manual collection to organize saves in this account."
          />
        ) : (
          accountCollections.map((col) => (
            <Pressable
              key={getCollectionKey(col.platform, col.id, col.platformAccountId)}
              accessibilityRole="button"
              onPress={() =>
                router.push({
                  pathname: "/collection/[id]",
                  params: {
                    id: col.id,
                    platform: col.platform,
                    ...(activeAccount ? { accountId: activeAccount.id } : {}),
                  },
                })
              }
              style={({ pressed }) => [
                styles.colRow,
                pressed && styles.colRowPressed,
              ]}
            >
              <View style={styles.colInfo}>
                <Text style={styles.colName}>{col.name}</Text>
                <Text style={styles.colMeta}>
                  {col.itemCount} {col.itemCount === 1 ? "save" : "saves"} ·{" "}
                  {col.source}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))
        )}
      </ScrollView>

      {/* Rename account modal */}
      <Modal
        visible={renameOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => {
          if (!renaming) setRenameOpen(false);
        }}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => {
              if (!renaming) setRenameOpen(false);
            }}
          />
          <View
            style={[
              styles.sheet,
              centeredFrameStyle(layout.modalMaxWidth),
              { paddingBottom: Math.max(insets.bottom, 16) + 10 },
            ]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                Rename {effectiveSlot === "alt" ? "Alt" : "Main"} account
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={hitSlop}
                disabled={renaming}
                onPress={() => setRenameOpen(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={19} color={colors.ink} />
              </Pressable>
            </View>
            <Text style={styles.sheetSubtitle}>
              Give this {meta.label} account a short label like @personal,
              @creator, or Work.
            </Text>

            <Input
              label="Account label"
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder={effectiveSlot === "alt" ? "Alt" : "Main"}
              maxLength={40}
              returnKeyType="done"
              onSubmitEditing={handleSaveRename}
              autoFocus
            />

            <Button
              label="Save label"
              variant="primary"
              size="lg"
              fullWidth
              loading={renaming}
              disabled={!renameDraft.trim() || renaming}
              onPress={handleSaveRename}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  summaryCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
  },
  topBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  accountActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  inlineActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
  },
  inlineActionBtnPressed: {
    backgroundColor: colors.line,
  },
  inlineActionText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
  inlineDeleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    backgroundColor: colors.destructiveTint,
  },
  inlineDeleteBtnPressed: {
    opacity: 0.8,
  },
  inlineDeleteText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.destructive,
  },
  title: {
    ...typography.screenTitle,
    fontSize: 24,
    color: colors.ink,
  },
  subtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  readOnlyBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  readOnlyCopy: {
    flex: 1,
    gap: 4,
  },
  readOnlyText: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.inkSecondary,
    lineHeight: 18,
  },
  readOnlyLink: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: colors.ink,
  },
  statsRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  statBox: {
    flex: 1,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSubtle,
    gap: 2,
  },
  statValue: {
    ...typography.sectionTitle,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  statLabel: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
    marginTop: spacing.xs,
  },
  colRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  colRowPressed: {
    backgroundColor: "#FAF9F5",
  },
  colInfo: {
    flex: 1,
    gap: 2,
  },
  colName: {
    ...typography.bodyMedium,
    color: colors.ink,
  },
  colMeta: {
    ...typography.caption,
    color: colors.muted,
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
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: "continuous",
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    gap: spacing.sm + 2,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  sheetSubtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
});
