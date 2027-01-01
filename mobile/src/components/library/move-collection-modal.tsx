import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OTHER_COLLECTION_ID } from "@saves-central/core";
import {
  centeredFrameStyle,
  colors,
  fonts,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import {
  getCollectionKey,
  type LibraryCollection,
  type SavedPost,
} from "@/types";

export interface MoveCollectionModalProps {
  visible: boolean;
  post: SavedPost | null;
  collections: LibraryCollection[];
  onSelectCollection: (collectionId: string) => Promise<void> | void;
  onClose: () => void;
}

export function MoveCollectionModal({
  visible,
  post,
  collections,
  onSelectCollection,
  onClose,
}: MoveCollectionModalProps) {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const [movingCollectionId, setMovingCollectionId] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    inFlightRef.current = false;
    setMovingCollectionId(null);
    setError(null);
  }, [visible, post?.id]);

  if (!post) return null;

  const isMoving = movingCollectionId !== null;
  const platformCollections = collections.filter(
    (col) =>
      col.platform === post.platform &&
      col.id !== OTHER_COLLECTION_ID &&
      col.source !== "virtual" &&
      (!post.platformAccountId ||
        !col.platformAccountId ||
        col.platformAccountId === post.platformAccountId),
  );

  const handleSelect = async (collectionId: string) => {
    if (inFlightRef.current || post.collectionIds.includes(collectionId)) {
      return;
    }
    inFlightRef.current = true;
    setMovingCollectionId(collectionId);
    setError(null);
    try {
      await onSelectCollection(collectionId);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not move this save. Please try again.",
      );
    } finally {
      inFlightRef.current = false;
      setMovingCollectionId(null);
    }
  };

  const handleRequestClose = () => {
    if (inFlightRef.current) return;
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={handleRequestClose}
    >
      <Pressable style={styles.backdrop} onPress={handleRequestClose}>
        <Pressable
          style={[
            styles.sheet,
            centeredFrameStyle(layout.modalMaxWidth),
            { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.md },
          ]}
          onPress={() => {}}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>Move to collection</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              disabled={isMoving}
              onPress={handleRequestClose}
              style={[styles.closeBtn, isMoving && styles.disabledControl]}
            >
              <Ionicons name="close" size={20} color={colors.ink} />
            </Pressable>
          </View>
          <Text style={styles.subtitle} numberOfLines={1}>
            {post.title || post.caption || post.ownerName || "Selected save"}
          </Text>

          {error ? (
            <View style={styles.errorBanner}>
              <Ionicons
                name="alert-circle-outline"
                size={15}
                color={colors.destructive}
              />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
          >
            {platformCollections.length === 0 ? (
              <Text style={styles.emptyText}>
                No collections for this platform yet. Create one in the
                Collections tab first.
              </Text>
            ) : (
              platformCollections.map((col) => {
                const isCurrent = post.collectionIds.includes(col.id);
                const isRowMoving = movingCollectionId === col.id;
                const rowDisabled = isMoving || isCurrent;
                return (
                  <Pressable
                    key={getCollectionKey(col.platform, col.id)}
                    accessibilityRole="button"
                    disabled={rowDisabled}
                    onPress={() => {
                      void handleSelect(col.id);
                    }}
                    style={({ pressed }) => [
                      styles.row,
                      isCurrent && styles.rowCurrent,
                      isRowMoving && styles.rowMoving,
                      isMoving && !isRowMoving && styles.rowDimmed,
                      pressed && !rowDisabled && styles.rowPressed,
                    ]}
                  >
                    <View style={styles.rowLeft}>
                      <Ionicons
                        name={isCurrent ? "folder" : "folder-outline"}
                        size={18}
                        color={colors.ink}
                      />
                      <View style={styles.rowCopy}>
                        <Text style={styles.rowName}>{col.name}</Text>
                        <Text style={styles.rowMeta}>
                          {col.itemCount}{" "}
                          {col.itemCount === 1 ? "save" : "saves"} ·{" "}
                          {col.source}
                        </Text>
                      </View>
                    </View>
                    {isRowMoving ? (
                      <ActivityIndicator size="small" color={colors.ink} />
                    ) : isCurrent ? (
                      <Ionicons
                        name="checkmark-circle"
                        size={20}
                        color={colors.ink}
                      />
                    ) : (
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={colors.muted}
                      />
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    maxHeight: "72%",
    gap: spacing.xs,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: spacing.xs,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  disabledControl: {
    opacity: 0.45,
  },
  subtitle: {
    ...typography.caption,
    color: colors.muted,
    marginBottom: spacing.xs,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    backgroundColor: colors.destructiveTint,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  emptyText: {
    ...typography.caption,
    color: colors.muted,
    textAlign: "center",
    paddingVertical: spacing.md,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: spacing.xs,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  rowCurrent: {
    backgroundColor: colors.accentTint,
    borderColor: colors.ink,
  },
  rowMoving: {
    borderColor: colors.ink,
    backgroundColor: colors.surfaceSubtle,
  },
  rowDimmed: {
    opacity: 0.5,
  },
  rowPressed: {
    opacity: 0.85,
  },
  rowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  rowCopy: {
    flex: 1,
  },
  rowName: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  rowMeta: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
});
