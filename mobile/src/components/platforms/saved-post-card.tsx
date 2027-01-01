import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { WebView } from "react-native-webview";
import { extractTikTokVideoId } from "@saves-central/core";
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

export interface SavedPostCardProps {
  post: SavedPost;
  collectionName?: string | null;
  /**
   * Controls whether live WebView embeds (Instagram / TikTok) are mounted for this card.
   * Defaults to `true`; virtualized lists pass `viewableIds.has(id)` so off-screen cards
   * keep a fixed-height placeholder without mounting dozens of simultaneous WebViews.
   */
  embedActive?: boolean;
  onPress: () => void;
  onMovePress?: () => void;
}

function fallbackAuthorLabel(platform: SavedPost["platform"]): string {
  switch (platform) {
    case "youtube":
      return "YouTube video";
    case "tiktok":
      return "TikTok video";
    case "instagram":
      return "Instagram post";
    case "pinterest":
      return "Pinterest pin";
    case "x":
      return "X post";
  }
}

function getInstagramEmbedUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return `${parsed.toString().replace(/\/$/, "")}/embed`;
  } catch {
    return null;
  }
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

function formatCompact(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  }
  return String(value);
}

/**
 * Editorial saved-post feed card used in All Saves and Collection stream views.
 *
 * - Pinterest & X render native images and structured copy directly.
 * - YouTube & TikTok render lightweight cached poster thumbnails with play/photo
 *   badges (avoiding TikTok `/embed/v2/` rate limits from mounting multiple WebViews
 *   inside scrolling feeds; live TikTok playback loads on demand in PostDetailScreen).
 * - Instagram mounts live embeds only while visible (`embedActive`).
 */
export const SavedPostCard = React.memo(function SavedPostCard({
  post,
  collectionName,
  embedActive = true,
  onPress,
  onMovePress,
}: SavedPostCardProps) {
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [tiktokThumbFailed, setTiktokThumbFailed] = useState(false);

  useEffect(() => {
    if (!embedActive) {
      setEmbedLoaded(false);
    }
  }, [embedActive]);

  useEffect(() => {
    setTiktokThumbFailed(false);
  }, [post.id]);

  const permalink = post.canonicalUrl || post.url;
  const author =
    post.platform === "pinterest"
      ? post.boardName || post.ownerName || "Pinterest pin"
      : post.ownerName || post.ownerUsername || fallbackAuthorLabel(post.platform);
  const savedLabel = formatSavedDate(post.savedAt);
  const firstMedia = post.media[0] ?? null;
  const palette = platformColors[post.platform];

  const embedUrl =
    post.platform === "instagram" ? getInstagramEmbedUrl(permalink) : null;
  const tiktokId =
    post.platform === "tiktok"
      ? extractTikTokVideoId(post.externalId, permalink)
      : null;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      {/* Compact editorial source & author header */}
      <View style={styles.headerRow}>
        <View
          style={[
            styles.platformIconTile,
            { backgroundColor: palette.bg, borderColor: palette.border },
          ]}
        >
          <PlatformIcon platform={post.platform} size={14} color={palette.fg} />
        </View>
        <View style={styles.authorBlock}>
          <Text style={styles.author} numberOfLines={1}>
            {author}
          </Text>
          {post.ownerUsername ? (
            <Text style={styles.handle} numberOfLines={1}>
              @{post.ownerUsername}
            </Text>
          ) : null}
        </View>
        {savedLabel ? <Text style={styles.dateText}>{savedLabel}</Text> : null}
      </View>

      {(post.platform === "pinterest" || post.platform === "x") && firstMedia ? (
        <View style={styles.mediaBox}>
          <Image
            source={{ uri: firstMedia.previewImageUrl || firstMedia.url }}
            style={styles.mediaImage}
            contentFit="cover"
            transition={160}
          />
          {post.media.length > 1 ? (
            <View style={styles.overlayPill}>
              <Ionicons
                name="albums-outline"
                size={12}
                color={colors.background}
              />
              <Text style={styles.overlayPillText}>1/{post.media.length}</Text>
            </View>
          ) : null}
          {post.platform === "pinterest" && post.isPrivate ? (
            <View style={[styles.overlayPill, styles.overlayPillLeft]}>
              <Ionicons
                name="lock-closed"
                size={11}
                color={colors.background}
              />
              <Text style={styles.overlayPillText}>Secret</Text>
            </View>
          ) : post.platform === "pinterest" && !post.alive ? (
            <View style={[styles.overlayPill, styles.overlayPillLeft]}>
              <Ionicons
                name="alert-circle-outline"
                size={12}
                color={colors.background}
              />
              <Text style={styles.overlayPillText}>Unavailable</Text>
            </View>
          ) : post.platform === "x" && firstMedia.type !== "photo" ? (
            <View style={[styles.overlayPill, styles.overlayPillLeft]}>
              <Ionicons
                name="videocam-outline"
                size={12}
                color={colors.background}
              />
              <Text style={styles.overlayPillText}>
                {firstMedia.type === "animated_gif" ? "GIF" : "Video"}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {post.platform === "youtube" && firstMedia ? (
        <View style={styles.videoBox}>
          <Image
            source={{ uri: firstMedia.previewImageUrl || firstMedia.url }}
            style={styles.mediaImage}
            contentFit="cover"
            transition={160}
          />
          <View style={styles.playBadge}>
            <Ionicons name="play" size={18} color={colors.ink} />
          </View>
        </View>
      ) : null}

      {post.platform === "tiktok" && tiktokId ? (
        <View style={[styles.videoBox, styles.embedBoxDark]}>
          {firstMedia && !tiktokThumbFailed ? (
            <Image
              source={{ uri: firstMedia.previewImageUrl || firstMedia.url }}
              style={styles.mediaImage}
              contentFit="cover"
              transition={160}
              onError={() => setTiktokThumbFailed(true)}
            />
          ) : (
            <View style={styles.embedLoaderOverlay}>
              <PlatformIcon
                platform="tiktok"
                size={26}
                color={colors.background}
              />
            </View>
          )}
          <View style={styles.playBadge}>
            <Ionicons
              name={post.isVideo ? "play" : "images-outline"}
              size={18}
              color={colors.ink}
            />
          </View>
          <View style={[styles.overlayPill, styles.overlayPillLeft]}>
            <Text style={styles.overlayPillText}>
              {post.isVideo ? "Video" : "Photos"}
            </Text>
          </View>
        </View>
      ) : null}

      {post.platform === "instagram" && embedUrl ? (
        <View style={styles.embedBox}>
          {embedActive ? (
            <>
              <WebView
                source={{ uri: embedUrl }}
                style={styles.embedWebView}
                allowsInlineMediaPlayback
                allowsFullscreenVideo
                javaScriptEnabled
                domStorageEnabled
                scrollEnabled={false}
                onLoadEnd={() => setEmbedLoaded(true)}
              />
              {!embedLoaded ? (
                <View style={styles.embedLoaderOverlay} pointerEvents="none">
                  {firstMedia ? (
                    <Image
                      source={{
                        uri: firstMedia.previewImageUrl || firstMedia.url,
                      }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                    />
                  ) : null}
                  <ActivityIndicator color={colors.ink} />
                </View>
              ) : null}
            </>
          ) : (
            <View style={styles.embedLoaderOverlay}>
              {firstMedia ? (
                <Image
                  source={{
                    uri: firstMedia.previewImageUrl || firstMedia.url,
                  }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              ) : (
                <PlatformIcon
                  platform={post.platform}
                  size={24}
                  color={colors.muted}
                />
              )}
            </View>
          )}
        </View>
      ) : null}

      {post.title ? (
        <Text style={styles.title} numberOfLines={2}>
          {post.title}
        </Text>
      ) : null}

      {post.caption ? (
        <Text style={styles.caption} numberOfLines={4}>
          {post.caption}
        </Text>
      ) : null}

      {(post.platform === "instagram" || post.platform === "tiktok") &&
      !embedUrl ? (
        <View style={styles.igPreviewRow}>
          <Ionicons name="play-circle-outline" size={16} color={colors.ink} />
          <Text style={styles.igPreviewText}>
            {post.platform === "tiktok"
              ? "Tap to open TikTok video"
              : "Tap to open Instagram post"}
          </Text>
        </View>
      ) : null}

      {post.platform === "x" && post.metrics ? (
        <View style={styles.metricsRow}>
          <MetricItem
            icon="chatbubble-outline"
            value={post.metrics.replyCount}
          />
          <MetricItem icon="repeat-outline" value={post.metrics.retweetCount} />
          <MetricItem icon="heart-outline" value={post.metrics.likeCount} />
          <MetricItem
            icon="bookmark-outline"
            value={post.metrics.bookmarkCount}
          />
        </View>
      ) : null}

      {post.hashtags.length > 0 ? (
        <View style={styles.tagsRow}>
          {post.hashtags.slice(0, 4).map((tag) => (
            <View key={tag} style={styles.tagPill}>
              <Text style={styles.tagText}>#{tag}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {collectionName || onMovePress ? (
        <View style={styles.footerRow}>
          <View style={styles.metaLeft}>
            {collectionName ? (
              <View style={styles.collectionPill}>
                <Ionicons
                  name="folder-outline"
                  size={12}
                  color={colors.muted}
                />
                <Text style={styles.collectionText} numberOfLines={1}>
                  {collectionName}
                </Text>
              </View>
            ) : null}
          </View>

          {onMovePress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Move post to collection"
              hitSlop={hitSlop}
              onPress={(event) => {
                event.stopPropagation();
                Haptics.selectionAsync().catch(() => {});
                onMovePress();
              }}
              style={({ pressed }) => [
                styles.moveButton,
                pressed && styles.moveButtonPressed,
              ]}
            >
              <Ionicons
                name="folder-open-outline"
                size={13}
                color={colors.ink}
              />
              <Text style={styles.moveButtonText}>Move</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
});

function MetricItem({
  icon,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  value: number | null | undefined;
}) {
  const formatted = formatCompact(value);
  if (!formatted) return null;
  return (
    <View style={styles.metricItem}>
      <Ionicons name={icon} size={13} color={colors.muted} />
      <Text style={styles.metricText}>{formatted}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 18,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardPressed: {
    backgroundColor: "#FAF9F5",
    borderColor: colors.lineStrong,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  platformIconTile: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  authorBlock: {
    flex: 1,
    gap: 1,
  },
  author: {
    ...typography.label,
    fontSize: 14,
    color: colors.ink,
  },
  handle: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  dateText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: colors.mutedSoft,
    fontVariant: ["tabular-nums"],
  },
  mediaBox: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: colors.surfaceSubtle,
  },
  videoBox: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  embedBox: {
    width: "100%",
    height: 460,
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
  },
  embedBoxDark: {
    backgroundColor: colors.ink,
  },
  embedWebView: {
    flex: 1,
    backgroundColor: "transparent",
  },
  embedLoaderOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaImage: {
    width: "100%",
    height: "100%",
  },
  playBadge: {
    position: "absolute",
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 3,
  },
  overlayPill: {
    position: "absolute",
    right: 10,
    top: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: "rgba(5, 4, 6, 0.76)",
  },
  overlayPillLeft: {
    right: undefined,
    left: 10,
  },
  overlayPillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.background,
    fontVariant: ["tabular-nums"],
  },
  title: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  caption: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  igPreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
  },
  igPreviewText: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
  },
  metricsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  metricItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  metricText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  tagsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
  },
  tagText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.muted,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
    paddingTop: spacing.xs + 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  metaLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  collectionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
    maxWidth: 180,
  },
  collectionText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.inkSecondary,
  },
  moveButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  moveButtonPressed: {
    backgroundColor: colors.accentTint,
  },
  moveButtonText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
});
