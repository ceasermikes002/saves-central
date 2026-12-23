import React, { useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ImportBatchResult } from "@/api/imports";
import { PlatformIcon } from "@/components/platforms";
import { Button, ScreenHeader } from "@/components/ui";
import { useLibrary } from "@/state";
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
import { PLATFORMS, type LibraryPlatform, type PlatformMeta } from "@/types";
import { ArchiveImportSheet } from "./archive-import-sheet";

const ARCHIVE_SHORT_DESCRIPTIONS: Record<LibraryPlatform, string> = {
  instagram: "JSON export (posts & collections)",
  youtube: "Google Takeout playlist CSVs",
  pinterest: "Privacy archive pins HTML",
  tiktok: "TikTok data export JSON",
  x: "Automatic bookmark sync",
};

function formatShortDate(iso: string | null): string {
  if (!iso) return "Not yet";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Not yet";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsed);
}

/**
 * Source directory & import hub for Saves Central.
 *
 * Uses progressive disclosure: everyday link saving sits in a high-contrast
 * top strip, X live sync occupies a single dedicated status card, and manual
 * archive sources live in a compact inset-grouped list that opens a focused
 * `ArchiveImportSheet` on tap.
 */
export function SyncScreen() {
  const router = useRouter();
  const layout = useResponsiveLayout();
  const {
    xStatus,
    importSummaries,
    refreshLibrary,
    connectXAccount,
    syncXNow,
    disconnectXAccount,
  } = useLibrary();

  const [activeArchivePlatform, setActiveArchivePlatform] =
    useState<PlatformMeta | null>(null);
  const [recentImports, setRecentImports] = useState<
    Partial<Record<LibraryPlatform, number>>
  >({});

  const archivePlatforms = useMemo(
    () => PLATFORMS.filter((entry) => entry.importMode === "archive"),
    [],
  );

  const summaryByPlatform = useMemo(() => {
    const map = new Map(importSummaries.map((item) => [item.platform, item]));
    return map;
  }, [importSummaries]);

  const handleXPrimaryAction = () => {
    if (xStatus.connected) {
      syncXNow().catch((err) => {
        Alert.alert(
          "Sync failed",
          err instanceof Error ? err.message : "Could not refresh X bookmarks.",
        );
      });
      return;
    }

    connectXAccount()
      .then((res) => {
        if (res.error) {
          Alert.alert("X connection failed", res.error);
        }
      })
      .catch((err) => {
        Alert.alert(
          "X connection failed",
          err instanceof Error
            ? err.message
            : "Could not start X authorization.",
        );
      });
  };

  const handleXDisconnect = () => {
    Haptics.selectionAsync().catch(() => {});
    Alert.alert(
      "Disconnect X?",
      "Your already-imported X bookmarks stay in Saves Central.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            disconnectXAccount().catch(() => {});
          },
        },
      ],
    );
  };

  const handleOpenArchivePlatform = (platform: PlatformMeta) => {
    Haptics.selectionAsync().catch(() => {});
    setActiveArchivePlatform(platform);
  };

  const handleArchiveImportComplete = (result: ImportBatchResult) => {
    setRecentImports((prev) => ({
      ...prev,
      [result.platform]: result.importedItems,
    }));
    refreshLibrary().catch(() => {});
  };

  const frameStyle = centeredFrameStyle(layout.readingMaxWidth);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={frameStyle}>
        <ScreenHeader
          title="Sync & import"
          subtitle="Connect accounts, drop exports, or save a link"
        />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          frameStyle,
          { paddingHorizontal: layout.horizontalPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Fast single-link intake action bar */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save any link"
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            router.push("/share" as never);
          }}
          style={({ pressed }) => [
            styles.quickSaveBar,
            pressed && styles.quickSaveBarPressed,
          ]}
        >
          <View style={styles.quickSaveIcon}>
            <Ionicons name="link-outline" size={19} color={colors.ink} />
          </View>
          <View style={styles.quickSaveCopy}>
            <Text style={styles.quickSaveTitle}>Save any link</Text>
            <Text style={styles.quickSaveSubtitle} numberOfLines={1}>
              Paste a post URL from any supported platform
            </Text>
          </View>
          <Ionicons name="arrow-forward" size={18} color={colors.accent} />
        </Pressable>

        {/* Live sync section (X) */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Live sync</Text>
          </View>

          <View style={styles.liveCard}>
            <View style={styles.liveHeader}>
              <View style={styles.liveIdentity}>
                <View style={styles.xTile}>
                  <PlatformIcon platform="x" size={19} color={colors.ink} />
                </View>
                <View style={styles.liveTitleBlock}>
                  <Text style={styles.liveTitle}>X Bookmarks</Text>
                  <Text style={styles.liveHandle} numberOfLines={1}>
                    {xStatus.connected && xStatus.xUsername
                      ? `@${xStatus.xUsername} — auto-syncs every ${xStatus.autoSyncIntervalDays} days`
                      : "Automatic bookmark & folder sync"}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.statusBadge,
                  xStatus.connected
                    ? styles.statusBadgeConnected
                    : styles.statusBadgeIdle,
                ]}
              >
                <View
                  style={[
                    styles.statusDot,
                    xStatus.connected
                      ? styles.statusDotConnected
                      : styles.statusDotIdle,
                  ]}
                />
                <Text
                  style={[
                    styles.statusBadgeText,
                    xStatus.connected && styles.statusBadgeTextConnected,
                  ]}
                >
                  {xStatus.connected ? "Live" : "Off"}
                </Text>
              </View>
            </View>

            {xStatus.connected ? (
              <View style={styles.metricsStrip}>
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>Last synced</Text>
                  <Text style={styles.metricValue}>
                    {formatShortDate(xStatus.lastSyncedAt)}
                  </Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>Saved bookmarks</Text>
                  <Text style={styles.metricValue}>
                    {xStatus.totalSavedItems}
                  </Text>
                </View>
              </View>
            ) : (
              <Text style={styles.liveDescription}>
                Sign in securely with X to keep your bookmarks and folders up to
                date without exporting files.
              </Text>
            )}

            <View style={styles.liveActions}>
              <Button
                label={xStatus.connected ? "Sync now" : "Connect X"}
                variant={xStatus.connected ? "accent" : "primary"}
                size="md"
                loading={xStatus.syncInProgress}
                icon={
                  <Ionicons
                    name={xStatus.connected ? "sync-outline" : "add-outline"}
                    size={17}
                    color={xStatus.connected ? colors.ink : colors.background}
                  />
                }
                onPress={handleXPrimaryAction}
                style={styles.flexBtn}
              />

              {xStatus.connected ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Disconnect X account"
                  hitSlop={hitSlop}
                  onPress={handleXDisconnect}
                  style={({ pressed }) => [
                    styles.disconnectIconButton,
                    pressed && styles.disconnectIconButtonPressed,
                  ]}
                >
                  <Ionicons
                    name="unlink-outline"
                    size={18}
                    color={colors.muted}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>

        {/* Archive exports section (inset grouped source list) */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Archive imports</Text>
            <Text style={styles.sectionMeta}>
              {archivePlatforms.length} sources
            </Text>
          </View>

          <View style={styles.groupedList}>
            {archivePlatforms.map((platform, index) => {
              const summary = summaryByPlatform.get(platform.id);
              const palette = platformColors[platform.id];
              const importedCount = recentImports[platform.id];
              const hasExisting = Boolean(summary && summary.totalItems > 0);
              const isLast = index === archivePlatforms.length - 1;

              return (
                <Pressable
                  key={platform.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Import ${platform.label} archive`}
                  onPress={() => handleOpenArchivePlatform(platform)}
                  style={({ pressed }) => [
                    styles.sourceRow,
                    pressed && styles.sourceRowPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.sourceIconTile,
                      {
                        backgroundColor: palette.bg,
                        borderColor: palette.border,
                      },
                    ]}
                  >
                    <PlatformIcon
                      platform={platform.id}
                      size={20}
                      color={palette.fg}
                    />
                  </View>

                  <View
                    style={[
                      styles.sourceRowMain,
                      !isLast && styles.sourceRowDivider,
                    ]}
                  >
                    <View style={styles.sourceCopy}>
                      <Text style={styles.sourceName}>{platform.label}</Text>
                      {importedCount !== undefined ? (
                        <View style={styles.recentBadgeRow}>
                          <Ionicons
                            name="checkmark-circle"
                            size={13}
                            color={colors.success}
                          />
                          <Text style={styles.recentBadgeText}>
                            Imported {importedCount}{" "}
                            {importedCount === 1 ? "save" : "saves"}
                          </Text>
                        </View>
                      ) : hasExisting && summary ? (
                        <Text style={styles.sourceSubtitle} numberOfLines={1}>
                          {summary.totalItems}{" "}
                          {summary.totalItems === 1 ? "save" : "saves"} in{" "}
                          {summary.collectionCount}{" "}
                          {summary.collectionCount === 1
                            ? "collection"
                            : "collections"}
                        </Text>
                      ) : (
                        <Text style={styles.sourceSubtitle} numberOfLines={1}>
                          {ARCHIVE_SHORT_DESCRIPTIONS[platform.id]}
                        </Text>
                      )}
                    </View>

                    <View style={styles.sourceTrailing}>
                      <View
                        style={[
                          styles.actionPill,
                          hasExisting && styles.actionPillUpdate,
                        ]}
                      >
                        <Text style={styles.actionPillText}>
                          {hasExisting ? "Update" : "Import"}
                        </Text>
                      </View>
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={colors.mutedSoft}
                      />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Quiet deduplication reassurance */}
        <View style={styles.footerNote}>
          <Ionicons
            name="shield-checkmark-outline"
            size={15}
            color={colors.mutedSoft}
          />
          <Text style={styles.footerNoteText}>
            Re-importing an archive merges cleanly—existing saves are never
            duplicated.
          </Text>
        </View>
      </ScrollView>

      <ArchiveImportSheet
        platform={activeArchivePlatform}
        summary={
          activeArchivePlatform
            ? summaryByPlatform.get(activeArchivePlatform.id)
            : undefined
        }
        onClose={() => setActiveArchivePlatform(null)}
        onImportComplete={handleArchiveImportComplete}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl + 12,
    gap: spacing.lg,
  },
  quickSaveBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderCurve: "continuous",
    backgroundColor: colors.ink,
  },
  quickSaveBarPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  quickSaveIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    borderCurve: "continuous",
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  quickSaveCopy: {
    flex: 1,
    gap: 1,
  },
  quickSaveTitle: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.background,
    letterSpacing: -0.2,
  },
  quickSaveSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 12.5,
    color: "rgba(255, 253, 248, 0.68)",
  },
  section: {
    gap: spacing.xs + 2,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.muted,
    letterSpacing: -0.1,
  },
  sectionMeta: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.mutedSoft,
    fontVariant: ["tabular-nums"],
  },
  liveCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm + 2,
  },
  liveHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  liveIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  xTile: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: "continuous",
    backgroundColor: platformColors.x.bg,
    borderWidth: 1,
    borderColor: platformColors.x.border,
    alignItems: "center",
    justifyContent: "center",
  },
  liveTitleBlock: {
    flex: 1,
    gap: 1,
  },
  liveTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  liveHandle: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.muted,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  statusBadgeConnected: {
    backgroundColor: colors.successTint,
  },
  statusBadgeIdle: {
    backgroundColor: colors.surfaceSubtle,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotConnected: {
    backgroundColor: colors.success,
  },
  statusDotIdle: {
    backgroundColor: colors.mutedSoft,
  },
  statusBadgeText: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: colors.muted,
  },
  statusBadgeTextConnected: {
    color: colors.success,
  },
  liveDescription: {
    ...typography.caption,
    color: colors.muted,
    lineHeight: 19,
  },
  metricsStrip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  metricCell: {
    flex: 1,
    gap: 2,
  },
  metricDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: colors.lineStrong,
    marginHorizontal: spacing.sm,
  },
  metricLabel: {
    fontFamily: fonts.regular,
    fontSize: 11.5,
    color: colors.muted,
  },
  metricValue: {
    fontFamily: fonts.semibold,
    fontSize: 14.5,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  liveActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  flexBtn: {
    flex: 1,
  },
  disconnectIconButton: {
    width: 48,
    height: 48,
    borderRadius: 13,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  disconnectIconButtonPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  groupedList: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  sourceRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    minHeight: 70,
  },
  sourceRowPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  sourceIconTile: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: spacing.sm,
  },
  sourceRowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
    paddingVertical: 14,
    paddingRight: 14,
  },
  sourceRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  sourceCopy: {
    flex: 1,
    gap: 2,
  },
  sourceName: {
    fontFamily: fonts.semibold,
    fontSize: 15.5,
    color: colors.ink,
    letterSpacing: -0.2,
  },
  sourceSubtitle: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  recentBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  recentBadgeText: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: colors.success,
    fontVariant: ["tabular-nums"],
  },
  sourceTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  actionPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  actionPillUpdate: {
    backgroundColor: colors.accentTint,
  },
  actionPillText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
  footerNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 4,
  },
  footerNoteText: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.mutedSoft,
    flex: 1,
    lineHeight: 18,
  },
});
