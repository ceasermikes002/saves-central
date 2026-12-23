import React, { useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { PlatformFilterBar } from "@/components/library";
import { PlatformBadge } from "@/components/platforms";
import { Button, EmptyState, Input, ScreenHeader } from "@/components/ui";
import { useLibrary } from "@/state";
import { colors, hitSlop, radii, spacing, typography } from "@/theme";
import {
  getCollectionKey,
  type ActivePlatformFilter,
  type LibraryCollection,
  type LibraryPlatform,
} from "@/types";

export function CollectionsScreen() {
  const router = useRouter();
  const {
    collections,
    createManualCollection,
    renameManualCollection,
    deleteManualCollection,
  } = useLibrary();

  const [platformFilter, setPlatformFilter] =
    useState<ActivePlatformFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [submitting, setSubmitting] = useState(false);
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

  const targetPlatform: LibraryPlatform =
    platformFilter === "all" ? "instagram" : platformFilter;

  const handleCreate = async () => {
    if (submitting || !newName.trim()) return;
    setSubmitting(true);
    try {
      await createManualCollection(targetPlatform, newName);
      setNewName("");
      setCreateOpen(false);
    } catch (caught) {
      Alert.alert(
        "Could not create collection",
        caught instanceof Error ? caught.message : "Try another name.",
      );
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
            deleteManualCollection(col.platform, col.id).catch((caught) => {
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

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScreenHeader
        title="Collections"
        subtitle={`${visibleCollections.length} across your library`}
        right={
          <Button
            label="New"
            variant="accent"
            size="sm"
            icon={<Ionicons name="add" size={16} color={colors.ink} />}
            onPress={() => setCreateOpen(true)}
          />
        }
      />

      <PlatformFilterBar value={platformFilter} onChange={setPlatformFilter} />

      <FlatList
        data={visibleCollections}
        keyExtractor={(item) => getCollectionKey(item.platform, item.id)}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/collection/[id]",
                params: { id: item.id, platform: item.platform },
              })
            }
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.iconBox}>
              <Ionicons
                name={
                  item.source === "virtual"
                    ? "file-tray-outline"
                    : "folder-outline"
                }
                size={20}
                color={colors.ink}
              />
            </View>
            <View style={styles.rowBody}>
              <View style={styles.rowTop}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <PlatformBadge platform={item.platform} />
              </View>
              <View style={styles.rowBottom}>
                <Text style={styles.meta}>
                  {item.itemCount} {item.itemCount === 1 ? "save" : "saves"} ·{" "}
                  {item.source === "import"
                    ? "Imported"
                    : item.source === "virtual"
                      ? "Unassigned"
                      : "Manual"}
                </Text>
                {item.source === "manual" ? (
                  <View style={styles.inlineActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Rename ${item.name}`}
                      hitSlop={hitSlop}
                      onPress={(event) => {
                        event.stopPropagation();
                        setRenamingCol(item);
                        setRenameValue(item.name);
                      }}
                      style={styles.iconAction}
                    >
                      <Ionicons
                        name="pencil-outline"
                        size={15}
                        color={colors.ink}
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${item.name}`}
                      hitSlop={hitSlop}
                      onPress={(event) => {
                        event.stopPropagation();
                        handleDelete(item);
                      }}
                      style={styles.iconAction}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={15}
                        color={colors.destructive}
                      />
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="folder-open-outline"
            title="No collections yet"
            description="Create a manual collection or sync/import from a platform to organize your saves."
            actionLabel="Create collection"
            onAction={() => setCreateOpen(true)}
          />
        }
      />

      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setCreateOpen(false)}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>New collection</Text>
            <Text style={styles.modalSubtitle}>
              Added to {targetPlatform.toUpperCase()} — preserved across future
              re-imports.
            </Text>
            <Input
              label="Collection name"
              placeholder="e.g. Packaging references"
              value={newName}
              onChangeText={setNewName}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Button
                label="Cancel"
                variant="secondary"
                onPress={() => setCreateOpen(false)}
                style={styles.actionFlex}
              />
              <Button
                label="Create"
                variant="primary"
                loading={submitting}
                disabled={!newName.trim()}
                onPress={handleCreate}
                style={styles.actionFlex}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(renamingCol)}
        transparent
        animationType="fade"
        onRequestClose={() => setRenamingCol(null)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setRenamingCol(null)}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Rename collection</Text>
            <Input
              label="Collection name"
              value={renameValue}
              onChangeText={setRenameValue}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Button
                label="Cancel"
                variant="secondary"
                onPress={() => setRenamingCol(null)}
                style={styles.actionFlex}
              />
              <Button
                label="Save"
                variant="primary"
                loading={submitting}
                disabled={!renameValue.trim()}
                onPress={handleRename}
                style={styles.actionFlex}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  listContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.xs + 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  rowPressed: {
    backgroundColor: "#FAF9F5",
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    gap: 5,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  rowBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  inlineActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  iconAction: {
    padding: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
  },
  name: {
    ...typography.cardTitle,
    color: colors.ink,
    flex: 1,
  },
  meta: {
    ...typography.caption,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "center",
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  modalSubtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  modalActions: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  actionFlex: {
    flex: 1,
  },
});
