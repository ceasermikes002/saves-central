import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { colors, fonts, hitSlop, radii, spacing } from "@/theme";

export interface LibrarySearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  aiMode: boolean;
  onToggleAiMode: () => void;
  onSubmit?: () => void;
  aiDisabled?: boolean;
  placeholder?: string;
}

export function LibrarySearchBar({
  value,
  onChangeText,
  aiMode,
  onToggleAiMode,
  onSubmit,
  aiDisabled = false,
  placeholder,
}: LibrarySearchBarProps) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.wrapper}>
      <View
        style={[
          styles.bar,
          focused && !aiMode && styles.barFocused,
          aiMode && styles.barAi,
        ]}
      >
        <Ionicons
          name={aiMode ? "sparkles" : "search-outline"}
          size={18}
          color={aiMode || focused ? colors.ink : colors.muted}
        />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            placeholder ??
            (aiMode
              ? "Ask AI across your saves…"
              : "Search captions, authors, #tags…")
          }
          placeholderTextColor={colors.mutedSoft}
          selectionColor={colors.ink}
          returnKeyType="search"
          onSubmitEditing={onSubmit}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        {value.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={hitSlop}
            onPress={() => onChangeText("")}
            style={styles.clearBtn}
          >
            <Ionicons name="close-circle" size={18} color={colors.mutedSoft} />
          </Pressable>
        ) : null}
        {!aiDisabled ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: aiMode }}
            accessibilityLabel="Toggle AI search"
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onToggleAiMode();
            }}
            style={({ pressed }) => [
              styles.aiToggle,
              aiMode && styles.aiToggleActive,
              pressed && styles.aiTogglePressed,
            ]}
          >
            <Ionicons
              name={aiMode ? "sparkles" : "sparkles-outline"}
              size={13}
              color={colors.ink}
            />
            <Text style={styles.aiToggleText}>AI</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: 46,
    paddingLeft: 14,
    paddingRight: 6,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1.25,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
  },
  barFocused: {
    borderColor: colors.ink,
    backgroundColor: colors.surfaceElevated,
  },
  barAi: {
    borderColor: colors.ink,
    backgroundColor: colors.accentTint,
  },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 15,
    color: colors.ink,
    paddingVertical: 10,
  },
  clearBtn: {
    padding: 2,
  },
  aiToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 11,
    borderRadius: 10,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceElevated,
  },
  aiToggleActive: {
    backgroundColor: colors.accent,
    borderColor: colors.ink,
  },
  aiTogglePressed: {
    opacity: 0.85,
  },
  aiToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
});
