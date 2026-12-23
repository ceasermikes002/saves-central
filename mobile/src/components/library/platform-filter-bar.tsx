import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { PlatformIcon } from "@/components/platforms";
import { colors, fonts, platformColors, spacing } from "@/theme";
import {
  PLATFORMS,
  type ActivePlatformFilter,
  type LibraryPlatform,
} from "@/types";

export interface PlatformFilterBarProps {
  value: ActivePlatformFilter;
  onChange: (next: ActivePlatformFilter) => void;
  includeAll?: boolean;
  includeComingSoon?: boolean;
  allLabel?: string;
}

/**
 * Editorial platform filter rail mirroring the web sidebar's active ink-and-lime
 * motif (solid `#050406` pill with `#B4F81A` icon accent when active).
 */
export function PlatformFilterBar({
  value,
  onChange,
  includeAll = true,
  includeComingSoon = false,
  allLabel = "All",
}: PlatformFilterBarProps) {
  const visiblePlatforms = PLATFORMS.filter(
    (entry) => includeComingSoon || entry.importMode !== "soon",
  );

  const handleSelect = (next: ActivePlatformFilter) => {
    const resolved: ActivePlatformFilter =
      includeAll && next === value && next !== "all" ? "all" : next;
    if (resolved === value) return;
    Haptics.selectionAsync().catch(() => {});
    onChange(resolved);
  };

  return (
    <View style={styles.wrapper}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.container}
      >
        {includeAll ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: value === "all" }}
            onPress={() => handleSelect("all")}
            style={({ pressed }) => [
              styles.pill,
              value === "all" && styles.pillActive,
              pressed && styles.pillPressed,
            ]}
          >
            <Text
              style={[
                styles.label,
                value === "all" && styles.labelActive,
              ]}
              numberOfLines={1}
            >
              {allLabel}
            </Text>
          </Pressable>
        ) : null}

        {visiblePlatforms.map((platform) => {
          const isActive = value === platform.id;
          return (
            <Pressable
              key={platform.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              accessibilityHint={
                includeAll && isActive ? "Double tap to clear filter" : undefined
              }
              onPress={() => handleSelect(platform.id)}
              style={({ pressed }) => [
                styles.pill,
                isActive && styles.pillActive,
                pressed && styles.pillPressed,
              ]}
            >
              <PlatformIcon
                platform={platform.id as LibraryPlatform}
                size={13}
                color={
                  isActive
                    ? colors.accent
                    : platformColors[platform.id as LibraryPlatform].fg
                }
              />
              <Text
                style={[styles.label, isActive && styles.labelActive]}
                numberOfLines={1}
              >
                {platform.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexGrow: 0,
    flexShrink: 0,
  },
  container: {
    paddingHorizontal: spacing.md,
    gap: 7,
    paddingTop: 2,
    paddingBottom: spacing.sm,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
  },
  pillActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  pillPressed: {
    opacity: 0.86,
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.inkSecondary,
  },
  labelActive: {
    fontFamily: fonts.semibold,
    color: colors.background,
  },
});
