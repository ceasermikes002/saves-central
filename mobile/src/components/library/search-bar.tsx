import React from "react";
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
  return (
    <View style={styles.wrapper}>
      <View style={[styles.bar, aiMode && styles.barAi]}>
        <Ionicons
          name={aiMode ? "sparkles" : "search-outline"}
          size={18}
          color={colors.ink}
        />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={
            placeholder ??
            (aiMode
              ? "Ask AI across your saves…"
              : "Search captions, authors, #tags…")
          }
          placeholderTextColor={colors.mutedSoft}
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
          >
            <Ionicons name="close-circle" size={18} color={colors.muted} />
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
            style={[styles.aiToggle, aiMode && styles.aiToggleActive]}
          >
            <Ionicons name="sparkles-outline" size={13} color={colors.ink} />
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
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.lineStrong,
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
  aiToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
  },
  aiToggleActive: {
    backgroundColor: colors.accent,
    borderColor: colors.ink,
  },
  aiToggleText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
  },
});
