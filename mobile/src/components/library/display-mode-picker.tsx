import React, { useState, type ComponentProps } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

export type DisplayModeIconName = ComponentProps<typeof Ionicons>["name"];

export interface DisplayModeOption<T extends string = string> {
  value: T;
  label: string;
  description: string;
  icon: DisplayModeIconName;
}

export interface DisplayModePickerProps<T extends string> {
  value: T;
  options: readonly DisplayModeOption<T>[];
  onChange: (next: T) => void;
  title?: string;
}

/**
 * Compact display-mode selector pill that opens a bottom-sheet picker.
 *
 * Used in All Saves, Collections, and Collection Detail utility bars so
 * switching between Cards, Grid, and Compact/Grouped list stays one tap away
 * without cluttering the header.
 */
export function DisplayModePicker<T extends string>({
  value,
  options,
  onChange,
  title = "Display",
}: DisplayModePickerProps<T>) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();

  const activeOption =
    options.find((option) => option.value === value) ?? options[0];

  if (!activeOption) return null;

  const handleOpen = () => {
    Haptics.selectionAsync().catch(() => {});
    setOpen(true);
  };

  const handleSelect = (next: T) => {
    if (next !== value) {
      Haptics.selectionAsync().catch(() => {});
      onChange(next);
    }
    setOpen(false);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${activeOption.label}`}
        hitSlop={hitSlop}
        onPress={handleOpen}
        style={({ pressed }) => [
          styles.trigger,
          pressed && styles.triggerPressed,
        ]}
      >
        <Ionicons name={activeOption.icon} size={14} color={colors.ink} />
        <Text style={styles.triggerLabel}>{activeOption.label}</Text>
        <Ionicons name="chevron-down" size={13} color={colors.muted} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable
            style={[
              styles.sheet,
              centeredFrameStyle(layout.modalMaxWidth),
              {
                paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.sm,
              },
            ]}
            onPress={() => {}}
          >
            <View style={styles.handle} />
            <View style={styles.header}>
              <Text style={styles.title}>{title}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close display picker"
                hitSlop={hitSlop}
                onPress={() => setOpen(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={18} color={colors.ink} />
              </Pressable>
            </View>

            <View style={styles.optionsList}>
              {options.map((option) => {
                const selected = option.value === value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => handleSelect(option.value)}
                    style={({ pressed }) => [
                      styles.optionRow,
                      selected && styles.optionRowSelected,
                      pressed && styles.optionRowPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.optionIconBox,
                        selected && styles.optionIconBoxSelected,
                      ]}
                    >
                      <Ionicons
                        name={option.icon}
                        size={18}
                        color={colors.ink}
                      />
                    </View>
                    <View style={styles.optionCopy}>
                      <Text style={styles.optionLabel}>{option.label}</Text>
                      <Text style={styles.optionDescription}>
                        {option.description}
                      </Text>
                    </View>
                    {selected ? (
                      <Ionicons
                        name="checkmark-circle"
                        size={20}
                        color={colors.ink}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  triggerPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  triggerLabel: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.ink,
  },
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
    gap: spacing.sm,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: spacing.xxs,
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
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  optionsList: {
    gap: spacing.xs,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  optionRowSelected: {
    borderColor: colors.ink,
    backgroundColor: colors.accentTint,
  },
  optionRowPressed: {
    opacity: 0.85,
  },
  optionIconBox: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  optionIconBoxSelected: {
    backgroundColor: colors.accent,
  },
  optionCopy: {
    flex: 1,
    gap: 2,
  },
  optionLabel: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  optionDescription: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
});
