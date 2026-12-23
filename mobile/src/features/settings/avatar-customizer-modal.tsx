import React, { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AvatarId, AvatarShape, PaletteName } from "@winkfold/avatars/core";
import { Button, Chip, UserAvatar } from "@/components/ui";
import {
  AVATAR_PACKS,
  AVATAR_PALETTES,
  AVATAR_SHAPES,
  DEFAULT_AVATAR_SHAPE,
  getAvatarsForPack,
  getEditableWinkfoldConfig,
  pickRandomAvatarConfig,
  resolveActiveAvatarMeta,
  serializeWinkfoldAvatarConfig,
  type SupportedAvatarPack,
  type WinkfoldAvatarConfig,
} from "@/lib/avatar";
import {
  centeredFrameStyle,
  colors,
  fonts,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import type { AuthUser } from "@/types";

export interface AvatarCustomizerModalProps {
  visible: boolean;
  user: AuthUser;
  onSave: (serializedImage: string | null) => Promise<void>;
  onClose: () => void;
}

export function AvatarCustomizerModal({
  visible,
  user,
  onSave,
  onClose,
}: AvatarCustomizerModalProps) {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const [draft, setDraft] = useState<WinkfoldAvatarConfig>(() =>
    getEditableWinkfoldConfig(user.image),
  );
  const [activePack, setActivePack] = useState<SupportedAvatarPack>(
    () => resolveActiveAvatarMeta(user).pack,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const initialDraft = getEditableWinkfoldConfig(user.image);
    setDraft(initialDraft);
    setActivePack(resolveActiveAvatarMeta(user, initialDraft).pack);
    setError(null);
  }, [visible, user]);

  const activeMeta = resolveActiveAvatarMeta(user, draft);
  const packAvatars = getAvatarsForPack(activePack);
  const activeShape: AvatarShape = draft.shape ?? DEFAULT_AVATAR_SHAPE;
  const activePalette: PaletteName | "default" = draft.colors ?? "default";
  const serializedDraft = serializeWinkfoldAvatarConfig(draft);
  const serializedCurrent = serializeWinkfoldAvatarConfig(
    getEditableWinkfoldConfig(user.image),
  );
  const hasChanges = serializedDraft !== serializedCurrent;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(serializedDraft);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save avatar.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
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
            <Text style={styles.title}>Customize avatar</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close avatar picker"
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.previewRow}>
            <UserAvatar user={user} size={68} overrideConfig={draft} />
            <View style={styles.previewInfo}>
              <Text style={styles.characterName}>{activeMeta.characterName}</Text>
              <View style={styles.quickActions}>
                <Button
                  label="Shuffle"
                  variant="secondary"
                  size="sm"
                  disabled={saving}
                  icon={
                    <Ionicons
                      name="shuffle-outline"
                      size={14}
                      color={colors.ink}
                    />
                  }
                  onPress={() => {
                    const next = pickRandomAvatarConfig(draft);
                    setDraft(next);
                    setActivePack(resolveActiveAvatarMeta(user, next).pack);
                  }}
                />
                <Button
                  label="Reset"
                  variant="ghost"
                  size="sm"
                  disabled={saving || serializedDraft === null}
                  onPress={() => {
                    const reset: WinkfoldAvatarConfig = {
                      shape: DEFAULT_AVATAR_SHAPE,
                    };
                    setDraft(reset);
                    setActivePack(resolveActiveAvatarMeta(user, reset).pack);
                  }}
                />
              </View>
            </View>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.sectionLabel}>Style pack</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillsRow}
            >
              {AVATAR_PACKS.map((pack) => (
                <Chip
                  key={pack.id}
                  label={pack.label}
                  active={pack.id === activePack}
                  onPress={() => setActivePack(pack.id)}
                />
              ))}
            </ScrollView>

            <View style={styles.avatarGrid}>
              {packAvatars.map((item) => {
                const selected = activeMeta.avatarId === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setDraft((prev) => ({
                        ...prev,
                        variant: undefined,
                        avatar: item.id as AvatarId,
                      }));
                    }}
                    style={[
                      styles.avatarTile,
                      selected && styles.avatarTileSelected,
                    ]}
                  >
                    <UserAvatar
                      user={user}
                      size={48}
                      overrideConfig={{
                        avatar: item.id as AvatarId,
                        colors: draft.colors,
                        shape: activeShape,
                      }}
                    />
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>Color palette</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillsRow}
            >
              {AVATAR_PALETTES.map((palette) => {
                const selected = palette.id === activePalette;
                return (
                  <Pressable
                    key={palette.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setDraft((prev) => ({
                        ...prev,
                        colors:
                          palette.id === "default" ? undefined : palette.id,
                      }));
                    }}
                    style={[
                      styles.palettePill,
                      selected && styles.palettePillSelected,
                    ]}
                  >
                    <View style={styles.swatchRow}>
                      {palette.swatches.map((hex, i) => (
                        <View
                          key={`${palette.id}-${i}`}
                          style={[styles.swatchDot, { backgroundColor: hex }]}
                        />
                      ))}
                    </View>
                    <Text
                      style={[
                        styles.paletteLabel,
                        selected && styles.paletteLabelSelected,
                      ]}
                    >
                      {palette.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.sectionLabel}>Shape</Text>
            <View style={styles.shapesRow}>
              {AVATAR_SHAPES.map((shape) => (
                <Chip
                  key={shape.id}
                  label={shape.label}
                  active={shape.id === activeShape}
                  onPress={() =>
                    setDraft((prev) => ({ ...prev, shape: shape.id }))
                  }
                />
              ))}
            </View>
          </ScrollView>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.footerRow}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={onClose}
              style={styles.footerBtn}
            />
            <Button
              label="Save avatar"
              variant="accent"
              loading={saving}
              disabled={!hasChanges}
              onPress={handleSave}
              style={styles.footerBtn}
            />
          </View>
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
    paddingBottom: spacing.xl,
    maxHeight: "86%",
    gap: spacing.sm,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: 4,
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
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  previewInfo: {
    flex: 1,
    gap: spacing.xs,
  },
  characterName: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  quickActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sectionLabel: {
    ...typography.label,
    color: colors.muted,
    marginTop: 4,
  },
  pillsRow: {
    gap: spacing.xs,
  },
  avatarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  avatarTile: {
    padding: 6,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  avatarTileSelected: {
    borderColor: colors.ink,
    backgroundColor: colors.accentTint,
    borderWidth: 2,
    padding: 5,
  },
  palettePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  palettePillSelected: {
    borderColor: colors.ink,
    backgroundColor: colors.ink,
  },
  swatchRow: {
    flexDirection: "row",
    gap: 3,
  },
  swatchDot: {
    width: 9,
    height: 9,
    borderRadius: radii.pill,
  },
  paletteLabel: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.ink,
  },
  paletteLabelSelected: {
    color: colors.background,
    fontFamily: fonts.semibold,
  },
  shapesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
  },
  footerRow: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  footerBtn: {
    flex: 1,
  },
});
