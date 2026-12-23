import React, { forwardRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, fonts, hitSlop, spacing, typography } from "@/theme";

export type InputRef = React.ComponentRef<typeof TextInput>;

export interface InputProps extends TextInputProps {
  label?: string;
  /** Optional inline accessory rendered on the trailing edge of the label row (e.g. "Forgot password?"). */
  labelRight?: React.ReactNode;
  /** Optional leading Ionicons glyph that brightens to ink on focus. */
  leftIcon?: keyof typeof Ionicons.glyphMap;
  error?: string | null;
  helperText?: string;
  isPassword?: boolean;
}

export const Input = forwardRef<InputRef, InputProps>(function Input(
  {
    label,
    labelRight,
    leftIcon,
    error,
    helperText,
    isPassword = false,
    style,
    onFocus,
    onBlur,
    editable = true,
    ...rest
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(isPassword);

  const iconColor = error
    ? colors.destructive
    : focused
      ? colors.ink
      : colors.mutedSoft;

  return (
    <View style={styles.field}>
      {label || labelRight ? (
        <View style={styles.labelRow}>
          {label ? <Text style={styles.label}>{label}</Text> : <View />}
          {labelRight}
        </View>
      ) : null}

      <View
        style={[
          styles.inputRow,
          focused && styles.inputRowFocused,
          error ? styles.inputRowError : null,
          !editable && styles.inputRowDisabled,
        ]}
      >
        {leftIcon ? (
          <Ionicons
            name={leftIcon}
            size={18}
            color={iconColor}
            style={styles.leadingIcon}
          />
        ) : null}

        <TextInput
          ref={ref}
          placeholderTextColor={colors.mutedSoft}
          selectionColor={colors.ink}
          secureTextEntry={hidden}
          editable={editable}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, style]}
          {...rest}
        />

        {isPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? "Show password" : "Hide password"}
            hitSlop={hitSlop}
            onPress={() => setHidden((prev) => !prev)}
            style={styles.eyeButton}
          >
            <Ionicons
              name={hidden ? "eye-outline" : "eye-off-outline"}
              size={19}
              color={focused ? colors.ink : colors.muted}
            />
          </Pressable>
        ) : null}
      </View>

      {error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: {
    gap: 7,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  label: {
    ...typography.label,
    color: colors.ink,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1.25,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 14,
  },
  inputRowFocused: {
    borderColor: colors.ink,
    backgroundColor: colors.surfaceElevated,
  },
  inputRowError: {
    borderColor: colors.destructive,
    backgroundColor: colors.surfaceElevated,
  },
  inputRowDisabled: {
    opacity: 0.65,
  },
  leadingIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.ink,
    paddingVertical: 12,
  },
  eyeButton: {
    minWidth: 36,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    marginRight: -6,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
  },
  helperText: {
    ...typography.caption,
    color: colors.muted,
  },
});
