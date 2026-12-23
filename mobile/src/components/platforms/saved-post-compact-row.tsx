import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import {
  colors,
  fonts,
  hitSlop,
  platformColors,
  radii,
  spacing,
  typography,
} from "@/theme";
import type { SavedPost } from "@/types";
import { PlatformIcon } from "./platform-badge";

export interface SavedPostCompactRowProps {
  post: SavedPost;
  collectionName?: string | null;
  onPress: () => void;
  onMovePress?: () => void;
}

function formatSavedDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

/**
 * Dense horizontal row for Compact / List display mode in All Saves and
 * Collection Detail. Keeps thumbnails, source badge, and move action accessible
 * in a single-row height for high-density browsing.
 */
export const SavedPostCompactRow = React.memo(function SavedPostCompactRow({
  post,
  collectionName,
  onPress,
  onMovePress,
}: SavedPostCompactRowProps) {
  const palette = platformColors[post.platform];
  const firstMedia = post.media[0] ?? null;
  const thumbUri = firstMedia?.previewImageUrl || firstMedia?.url || null;
  const author =
    post.platform === "pinterest"
      ? post.boardName || post.ownerName || "Pinterest pin"
      : post.ownerName ||
        (post.ownerUsername ? `@${post.ownerUsername}` : `${post.platform} save`);
  const headline = post.title || post.caption || author;
  const savedLabel = formatSavedDate(post.savedAt);
  const metaParts = [author, collectionName, savedLabel].filter(
    (part): part is string => Boolean(part),
  );

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View
        style={[
          styles.thumb,
          { backgroundColor: palette.bg, borderColor: palette.border },
        ]}
      >
        {thumbUri ? (
          <Image
            source={{ uri: thumbUri }}
            style={styles.thumbImage}
            contentFit="cover"
            transition={120}
          />
        ) : (
          <PlatformIcon platform={post.platform} size={18} color={palette.fg} />
        )}
      </View>

      <View style={styles.body}>
        <Text style={styles.headline} numberOfLines={2}>
          {headline}
        </Text>
        <View style={styles.metaRow}>
          <View
            style={[
              styles.sourceDot,
              { backgroundColor: palette.bg, borderColor: palette.border },
            ]}
          >
            <PlatformIcon
              platform={post.platform}
              size={10}
              color={palette.fg}
            />
          </View>
          <Text style={styles.metaText} numberOfLines={1}>
            {metaParts.join(" · ")}
          </Text>
        </View>
      </View>

      {onMovePress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Move to collection"
          hitSlop={hitSlop}
          onPress={(event) => {
            event.stopPropagation();
            Haptics.selectionAsync().catch(() => {});
            onMovePress();
          }}
          style={({ pressed }) => [
            styles.moveBtn,
            pressed && styles.moveBtnPressed,
          ]}
        >
          <Ionicons name="folder-outline" size={16} color={colors.ink} />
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
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  rowPressed: {
    backgroundColor: "#FAF9F5",
  },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: radii.sm,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
  body: {
    flex: 1,
    gap: 4,
  },
  headline: {
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 19,
    color: colors.ink,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  sourceDot: {
    width: 17,
    height: 17,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  metaText: {
    ...typography.micro,
    color: colors.muted,
    flex: 1,
  },
  moveBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  moveBtnPressed: {
    backgroundColor: colors.line,
  },
});
