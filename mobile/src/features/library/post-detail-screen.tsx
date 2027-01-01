import React, { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { extractTikTokVideoId, extractYouTubeVideoId } from "@saves-central/core";
import { SITE_BASE_URL } from "@/api";
import { MoveCollectionModal } from "@/components/library";
import { PlatformBadge } from "@/components/platforms";
import { Button, EmptyState } from "@/components/ui";
import { useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";

function getInstagramEmbedUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return `${parsed.toString().replace(/\/$/, "")}/embed`;
  } catch {
    return url;
  }
}

export function PostDetailScreen({ postId }: { postId: string }) {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { getPostById, getCollectionsForAccount, movePostToCollection } =
    useLibrary();
  const post = getPostById(postId);

  const [slideIndex, setSlideIndex] = useState(0);
  const [embedActive, setEmbedActive] = useState(
    () => post?.platform === "instagram" || post?.platform === "tiktok",
  );
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);
  const carouselRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const horizontalGutter = Math.max(
    layout.horizontalPadding,
    insets.left,
    insets.right,
  );
  const effectiveContentWidth = Math.min(
    layout.width,
    layout.readingMaxWidth + horizontalGutter * 2,
  );
  const carouselWidth = Math.max(240, effectiveContentWidth - horizontalGutter * 2);

  // Re-align paging carousel offset when rotating or folding/unfolding changes width.
  useEffect(() => {
    if (slideIndex > 0) {
      carouselRef.current?.scrollTo({
        x: slideIndex * carouselWidth,
        animated: false,
      });
    }
  }, [carouselWidth, slideIndex]);

  if (!post) {
    return (
      <View style={styles.missingWrap}>
        <EmptyState
          icon="alert-circle-outline"
          title="Save not found"
          description="This item may have been removed or moved from your library."
        />
      </View>
    );
  }

  const permalink = post.canonicalUrl || post.url;
  const author = post.ownerName || post.ownerUsername || "Saved post";
  const youtubeId =
    post.platform === "youtube"
      ? extractYouTubeVideoId(post.externalId, permalink)
      : null;
  const tiktokId =
    post.platform === "tiktok"
      ? extractTikTokVideoId(post.externalId, permalink)
      : null;
  const firstMedia = post.media[0] ?? null;
  const accountCollections = getCollectionsForAccount(
    post.platform,
    post.platformAccountId,
  );
  const currentCollections = accountCollections.filter((col) =>
    post.collectionIds.includes(col.id),
  );

  const openOriginal = () => {
    WebBrowser.openBrowserAsync(permalink, {
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.AUTOMATIC,
    }).catch(() => {});
  };

  return (
    <View style={styles.container}>
      <ScrollView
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
        <View style={styles.headerRow}>
          <View style={styles.authorBlock}>
            <Text style={styles.author}>{author}</Text>
            {post.ownerUsername ? (
              <Text style={styles.handle}>@{post.ownerUsername}</Text>
            ) : null}
          </View>
          <PlatformBadge platform={post.platform} />
        </View>

        {(post.platform === "pinterest" || post.platform === "x") &&
        post.media.length > 0 ? (
          <View style={styles.carouselWrap}>
            <ScrollView
              ref={carouselRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(event) => {
                const next = Math.round(
                  event.nativeEvent.contentOffset.x / carouselWidth,
                );
                setSlideIndex(next);
              }}
            >
              {post.media.map((media, idx) => (
                <Image
                  key={`${media.url}-${idx}`}
                  source={{ uri: media.previewImageUrl || media.url }}
                  style={[styles.carouselImage, { width: carouselWidth }]}
                  contentFit="cover"
                />
              ))}
            </ScrollView>
            {post.media.length > 1 ? (
              <View style={styles.dotsRow}>
                {post.media.map((_, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.dot,
                      idx === slideIndex && styles.dotActive,
                    ]}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {post.platform === "youtube" && youtubeId ? (
          <View style={styles.embedContainer}>
            {embedActive ? (
              <WebView
                source={{
                  uri: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}?rel=0&playsinline=1`,
                  headers: { Referer: SITE_BASE_URL },
                }}
                style={styles.webview}
                javaScriptEnabled
                domStorageEnabled
                allowsInlineMediaPlayback
                allowsFullscreenVideo
              />
            ) : (
              <Pressable
                style={styles.embedPlaceholder}
                onPress={() => setEmbedActive(true)}
              >
                <Image
                  source={{
                    uri: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
                  }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
                <View style={styles.playOverlay}>
                  <Ionicons name="play" size={24} color={colors.ink} />
                </View>
              </Pressable>
            )}
          </View>
        ) : null}

        {post.platform === "tiktok" && tiktokId ? (
          <View
            style={
              embedActive || firstMedia
                ? styles.tiktokEmbedContainer
                : styles.igEmbedContainer
            }
          >
            {embedActive ? (
              <WebView
                source={{
                  uri: `https://www.tiktok.com/player/v1/${encodeURIComponent(tiktokId)}?embed_from=oembed&music_info=1&description=1`,
                }}
                style={styles.tiktokWebview}
                javaScriptEnabled
                domStorageEnabled
                allowsInlineMediaPlayback
                allowsFullscreenVideo
              />
            ) : firstMedia ? (
              <Pressable
                style={styles.embedPlaceholder}
                onPress={() => setEmbedActive(true)}
              >
                <Image
                  source={{
                    uri: firstMedia.previewImageUrl || firstMedia.url,
                  }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
                <View style={styles.playOverlay}>
                  <Ionicons name="play" size={24} color={colors.ink} />
                </View>
              </Pressable>
            ) : (
              <View style={styles.igIdleBox}>
                <Ionicons name="logo-tiktok" size={24} color={colors.ink} />
                <Text style={styles.igIdleTitle}>
                  {post.isVideo ? "TikTok video embed" : "TikTok photo slideshow"}
                </Text>
                <Text style={styles.igIdleSubtitle}>
                  {post.isVideo
                    ? "Load the live TikTok video player here, or open directly in TikTok."
                    : "TikTok's embedded player often blocks Photo Mode slideshows. Open directly in TikTok, or try loading the player below."}
                </Text>
                <Button
                  label={post.isVideo ? "Load video" : "Try embedded player"}
                  variant="accent"
                  size="sm"
                  onPress={() => setEmbedActive(true)}
                />
              </View>
            )}
          </View>
        ) : null}

        {post.platform === "instagram" ? (
          <View style={styles.igEmbedContainer}>
            {embedActive ? (
              <WebView
                source={{ uri: getInstagramEmbedUrl(permalink) }}
                style={styles.webview}
                javaScriptEnabled
                domStorageEnabled
                allowsInlineMediaPlayback
              />
            ) : (
              <View style={styles.igIdleBox}>
                <Ionicons name="logo-instagram" size={24} color={colors.ink} />
                <Text style={styles.igIdleTitle}>Instagram post embed</Text>
                <Text style={styles.igIdleSubtitle}>
                  Load the live Instagram embed here, or open directly in the
                  Instagram app.
                </Text>
                <Button
                  label="Load embed"
                  variant="accent"
                  size="sm"
                  onPress={() => setEmbedActive(true)}
                />
              </View>
            )}
          </View>
        ) : null}

        {post.title ? <Text style={styles.title}>{post.title}</Text> : null}
        {post.caption ? (
          <Text style={styles.caption}>{post.caption}</Text>
        ) : null}

        {post.hashtags.length > 0 ? (
          <View style={styles.tagsRow}>
            {post.hashtags.map((tag) => (
              <View key={tag} style={styles.tagPill}>
                <Text style={styles.tagText}>#{tag}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.metaCard}>
          <Text style={styles.metaLabel}>Collections</Text>
          <Text style={styles.metaValue}>
            {currentCollections.length > 0
              ? currentCollections.map((c) => c.name).join(", ")
              : "Unassigned (Other)"}
          </Text>
        </View>

        <View style={styles.actionsRow}>
          <Button
            label="Move collection"
            variant="secondary"
            icon={
              <Ionicons
                name="folder-outline"
                size={16}
                color={colors.ink}
              />
            }
            onPress={() => setMoveSheetOpen(true)}
            style={styles.actionFlex}
          />
          <Button
            label="Open original"
            variant="primary"
            icon={
              <Ionicons
                name="open-outline"
                size={16}
                color={colors.background}
              />
            }
            onPress={openOriginal}
            style={styles.actionFlex}
          />
        </View>
      </ScrollView>

      <MoveCollectionModal
        visible={moveSheetOpen}
        post={post}
        collections={accountCollections}
        onClose={() => setMoveSheetOpen(false)}
        onSelectCollection={async (collectionId) => {
          await movePostToCollection(
            post.id,
            collectionId,
            post.platformAccountId ?? undefined,
          );
          setMoveSheetOpen(false);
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
  missingWrap: {
    flex: 1,
    padding: spacing.md,
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  authorBlock: {
    flex: 1,
  },
  author: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  handle: {
    ...typography.caption,
    color: colors.muted,
  },
  carouselWrap: {
    gap: spacing.xs,
  },
  carouselImage: {
    aspectRatio: 4 / 3,
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceSubtle,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
  },
  dotActive: {
    width: 18,
    backgroundColor: colors.ink,
  },
  embedContainer: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: radii.lg,
    overflow: "hidden",
    backgroundColor: colors.ink,
  },
  embedPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  playOverlay: {
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 3,
  },
  igEmbedContainer: {
    width: "100%",
    minHeight: 240,
    borderRadius: radii.lg,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  tiktokEmbedContainer: {
    width: "100%",
    aspectRatio: 9 / 14,
    maxHeight: 540,
    borderRadius: radii.lg,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.ink,
  },
  tiktokWebview: {
    flex: 1,
    backgroundColor: colors.ink,
  },
  igIdleBox: {
    flex: 1,
    minHeight: 220,
    padding: spacing.lg,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
  },
  igIdleTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  igIdleSubtitle: {
    ...typography.caption,
    color: colors.muted,
    textAlign: "center",
    maxWidth: 260,
    marginBottom: spacing.xs,
  },
  webview: {
    flex: 1,
    minHeight: 360,
  },
  title: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  caption: {
    ...typography.body,
    color: colors.inkSecondary,
  },
  tagsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
  },
  tagText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.muted,
  },
  metaCard: {
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
    gap: 4,
  },
  metaLabel: {
    ...typography.caption,
    color: colors.muted,
  },
  metaValue: {
    ...typography.bodyMedium,
    color: colors.ink,
  },
  actionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  actionFlex: {
    flex: 1,
  },
});
