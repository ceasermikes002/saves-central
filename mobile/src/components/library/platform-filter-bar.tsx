import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Chip } from "@/components/ui";
import { PlatformIcon } from "@/components/platforms";
import { colors, spacing } from "@/theme";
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
}

export function PlatformFilterBar({
  value,
  onChange,
  includeAll = true,
  includeComingSoon = false,
}: PlatformFilterBarProps) {
  const visiblePlatforms = PLATFORMS.filter(
    (entry) => includeComingSoon || entry.importMode !== "soon",
  );

  return (
    <View style={styles.wrapper}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.container}
      >
        {includeAll ? (
          <Chip
            label="All saves"
            active={value === "all"}
            onPress={() => onChange("all")}
          />
        ) : null}
        {visiblePlatforms.map((platform) => {
          const isActive = value === platform.id;
          return (
            <Chip
              key={platform.id}
              label={platform.label}
              active={isActive}
              icon={
                <PlatformIcon
                  platform={platform.id as LibraryPlatform}
                  size={14}
                  color={isActive ? colors.background : colors.inkSecondary}
                />
              }
              onPress={() => onChange(platform.id)}
            />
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
    marginBottom: spacing.xs,
  },
  container: {
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
    paddingTop: 2,
    paddingBottom: spacing.sm,
  },
});
