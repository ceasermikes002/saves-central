import React from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import * as Haptics from "expo-haptics";
import { colors, fonts, radii } from "@/theme";

export interface ChipProps {
  label: string;
  active?: boolean;
  accent?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  onPress?: () => void;
}

export function Chip({
  label,
  active = false,
  accent = false,
  disabled = false,
  icon,
  onPress,
}: ChipProps) {
  const handlePress = () => {
    if (disabled) return;
    Haptics.selectionAsync().catch(() => {});
    onPress?.();
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.chip,
        active && (accent ? styles.chipAccent : styles.chipActive),
        disabled && styles.chipDisabled,
        pressed && !disabled && styles.chipPressed,
      ]}
    >
      {icon}
      <Text
        style={[
          styles.label,
          active && (accent ? styles.labelAccent : styles.labelActive),
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  chipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  chipAccent: {
    backgroundColor: colors.accent,
    borderColor: colors.ink,
  },
  chipPressed: {
    opacity: 0.84,
  },
  chipDisabled: {
    opacity: 0.55,
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkSecondary,
  },
  labelActive: {
    color: colors.background,
    fontFamily: fonts.semibold,
  },
  labelAccent: {
    color: colors.ink,
    fontFamily: fonts.semibold,
  },
});
