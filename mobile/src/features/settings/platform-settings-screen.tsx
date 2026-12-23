import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlatformBadge } from "@/components/platforms";
import { Button, EmptyState } from "@/components/ui";
import { useAuth, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import { getCollectionKey, PLATFORMS, type LibraryPlatform } from "@/types";

export function PlatformSettingsScreen({
  platform,
}: {
  platform: LibraryPlatform;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { accountOverview } = useAuth();
  const { collections, posts, importSummaries } = useLibrary();
  const meta = PLATFORMS.find((entry) => entry.id === platform);

  const platformCollections = collections.filter(
    (col) => col.platform === platform,
  );
  const importSummary = importSummaries.find(
    (entry) => entry.platform === platform,
  );

  const statsCount = (() => {
    const stats = accountOverview?.stats;
    if (stats) {
      if (platform === "instagram") return stats.instagramItems;
      if (platform === "x") return stats.xItems;
      if (platform === "youtube") return stats.youtubeItems;
      if (platform === "pinterest") return stats.pinterestItems;
      if (platform === "tiktok") return stats.tiktokItems;
    }
    if (importSummary) return importSummary.totalItems;
    return posts.filter((post) => post.platform === platform).length;
  })();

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
        <PlatformBadge platform={platform} />
        <Text style={styles.title}>{meta.label} workspace</Text>
        <Text style={styles.subtitle}>{meta.importHint}</Text>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{statsCount}</Text>
            <Text style={styles.statLabel}>Saved posts</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{platformCollections.length}</Text>
            <Text style={styles.statLabel}>Collections</Text>
          </View>
        </View>

        <Button
          label="Open Sync & Import"
          variant="accent"
          onPress={() => router.push("/(tabs)/sync")}
        />
      </View>

      <Text style={styles.sectionTitle}>Collections</Text>
      {platformCollections.length === 0 ? (
        <EmptyState
          icon="folder-outline"
          title={`No ${meta.label} collections`}
          description="Import or create a manual collection to organize saves here."
        />
      ) : (
        platformCollections.map((col) => (
          <Pressable
            key={getCollectionKey(col.platform, col.id)}
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/collection/[id]",
                params: { id: col.id, platform: col.platform },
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
  title: {
    ...typography.screenTitle,
    fontSize: 24,
    color: colors.ink,
  },
  subtitle: {
    ...typography.caption,
    color: colors.muted,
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
});
