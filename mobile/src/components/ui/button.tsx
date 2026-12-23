import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import * as Haptics from "expo-haptics";
import { colors, fonts, spacing } from "@/theme";

type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "destructive";
type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends Omit<PressableProps, "style"> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  variant = "primary",
  size = "md",
  loading = false,
  disabled = false,
  fullWidth = false,
  icon,
  trailingIcon,
  style,
  onPress,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  const handlePress: PressableProps["onPress"] = (event) => {
    if (isDisabled) return;
    Haptics.selectionAsync().catch(() => {});
    onPress?.(event);
  };

  const spinnerColor =
    variant === "primary"
      ? colors.background
      : variant === "destructive"
        ? colors.destructive
        : colors.ink;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.base,
        sizeStyles[size],
        variantContainerStyles[variant],
        fullWidth && styles.fullWidth,
        pressed && !isDisabled && styles.pressedScale,
        pressed && !isDisabled && variantPressedStyles[variant],
        isDisabled && styles.disabled,
        style,
      ]}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : (
        <>
          {icon}
          <Text
            style={[
              styles.label,
              sizeLabelStyles[size],
              variantLabelStyles[variant],
            ]}
            numberOfLines={1}
          >
            {label}
          </Text>
          {trailingIcon}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
  },
  fullWidth: {
    width: "100%",
  },
  pressedScale: {
    transform: [{ scale: 0.985 }],
  },
  disabled: {
    opacity: 0.48,
  },
  label: {
    fontFamily: fonts.semibold,
    letterSpacing: -0.15,
  },
});

const sizeStyles = StyleSheet.create({
  sm: { minHeight: 38, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 11 },
  md: { minHeight: 48, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 13 },
  lg: { minHeight: 54, paddingHorizontal: 22, paddingVertical: 15, borderRadius: 15 },
});

const sizeLabelStyles = StyleSheet.create({
  sm: { fontSize: 13 },
  md: { fontSize: 15 },
  lg: { fontSize: 16 },
});

const variantContainerStyles = StyleSheet.create({
  primary: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  accent: {
    backgroundColor: colors.accent,
    borderColor: colors.ink,
  },
  secondary: {
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.lineStrong,
  },
  ghost: {
    backgroundColor: "transparent",
    borderColor: "transparent",
  },
  destructive: {
    backgroundColor: colors.destructiveTint,
    borderColor: "#F5C2C0",
  },
});

const variantPressedStyles = StyleSheet.create({
  primary: { backgroundColor: "#1F1E22" },
  accent: { backgroundColor: colors.accentPressed },
  secondary: { backgroundColor: colors.surfaceSubtle },
  ghost: { backgroundColor: colors.surfaceSubtle },
  destructive: { backgroundColor: "#FDE2E1" },
});

const variantLabelStyles = StyleSheet.create({
  primary: { color: colors.background },
  accent: { color: colors.ink },
  secondary: { color: colors.ink },
  ghost: { color: colors.ink },
  destructive: { color: colors.destructive },
});
