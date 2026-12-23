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

export interface SavedPostGridTileProps {
  post: SavedPost;
  collectionName?: string | null;
  onPress: () => void;
  onMovePress?: () => void;
}

/**
 * Visual gallery tile for 2–4 column Grid views in All Saves and Collection Detail.
 *
 * Renders a cached thumbnail when available and falls back to a platform-tinted
 * typographic preview for text-only posts (such as X bookmarks) so every tile
 * stays scannable at a glance.
 */
export const SavedPostGridTile = React.memo(function SavedPostGridTile({
  post,
  collectionName,
  onPress,
  onMovePress,
}: SavedPostGridTileProps) {
  const palette = platformColors[post.platform];
  const firstMedia = post.media[0] ?? null;
  const thumbUri = firstMedia?.previewImageUrl || firstMedia?.url || null;
  const author =
    post.platform === "pinterest"
      ? post.boardName || post.ownerName || "Pinterest pin"
      : post.ownerName ||
        (post.ownerUsername ? `@${post.ownerUsername}` : `${post.platform} save`);
  const headline = post.title || post.caption || author;
  const showPlayBadge =
    post.isVideo ||
    post.platform === "youtube" ||
    post.platform === "tiktok" ||
    firstMedia?.type === "video";

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
    >
      <View style={[styles.mediaStage, { backgroundColor: palette.bg }]}>
        {thumbUri ? (
          <Image
            source={{ uri: thumbUri }}
            style={styles.mediaImage}
            contentFit="cover"
            transition={140}
          />
        ) : (
          <View style={styles.textStage}>
            <Text style={styles.textStageQuote} numberOfLines={5}>
              {post.caption || post.title || author}
            </Text>
          </View>
        )}

        <View
          style={[
            styles.platformPill,
            { backgroundColor: palette.bg, borderColor: palette.border },
          ]}
        >
          <PlatformIcon platform={post.platform} size={11} color={palette.fg} />
        </View>

        {showPlayBadge && thumbUri ? (
          <View style={styles.playPill}>
            <Ionicons name="play" size={11} color={colors.ink} />
          </View>
        ) : null}

        {post.media.length > 1 ? (
          <View style={styles.countPill}>
            <Ionicons
              name="albums-outline"
              size={10}
              color={colors.background}
            />
            <Text style={styles.countPillText}>{post.media.length}</Text>
          </View>
        ) : null}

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
            <Ionicons
              name="folder-outline"
              size={13}
              color={colors.background}
            />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Text style={styles.headline} numberOfLines={2}>
          {headline}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {collectionName ? `${author} · ${collectionName}` : author}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
    overflow: "hidden",
  },
  tilePressed: {
    opacity: 0.9,
  },
  mediaStage: {
    width: "100%",
    aspectRatio: 1,
    position: "relative",
    overflow: "hidden",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  mediaImage: {
    width: "100%",
    height: "100%",
  },
  textStage: {
    flex: 1,
    paddingHorizontal: spacing.sm,
    paddingTop: 38,
    paddingBottom: spacing.sm,
    justifyContent: "flex-start",
  },
  textStageQuote: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.inkSecondary,
    lineHeight: 17,
  },
  platformPill: {
    position: "absolute",
    top: spacing.xs,
    left: spacing.xs,
    width: 24,
    height: 24,
    borderRadius: radii.sm,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  moveBtn: {
    position: "absolute",
    top: spacing.xs,
    right: spacing.xs,
    width: 26,
    height: 26,
    borderRadius: radii.pill,
    backgroundColor: "rgba(5, 4, 6, 0.64)",
    alignItems: "center",
    justifyContent: "center",
  },
  moveBtnPressed: {
    backgroundColor: colors.ink,
  },
  playPill: {
    position: "absolute",
    bottom: spacing.xs,
    left: spacing.xs,
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 1,
  },
  countPill: {
    position: "absolute",
    bottom: spacing.xs,
    right: spacing.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: "rgba(5, 4, 6, 0.72)",
  },
  countPillText: {
    fontFamily: fonts.semibold,
    fontSize: 10,
    color: colors.background,
  },
  footer: {
    paddingHorizontal: spacing.sm - 2,
    paddingVertical: spacing.xs + 1,
    gap: 3,
  },
  headline: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 17,
    color: colors.ink,
  },
  meta: {
    ...typography.micro,
    color: colors.muted,
  },
});
