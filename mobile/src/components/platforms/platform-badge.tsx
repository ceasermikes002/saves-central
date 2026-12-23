import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { fonts, platformColors, radii } from "@/theme";
import { PLATFORMS, type LibraryPlatform } from "@/types";

const IONICON_PLATFORM_ICONS: Record<
  Exclude<LibraryPlatform, "x">,
  keyof typeof Ionicons.glyphMap
> = {
  instagram: "logo-instagram",
  youtube: "logo-youtube",
  pinterest: "logo-pinterest",
  tiktok: "logo-tiktok",
};

export function PlatformIcon({
  platform,
  size = 14,
  color,
}: {
  platform: LibraryPlatform;
  size?: number;
  color?: string;
}) {
  const resolvedColor = color ?? platformColors[platform].fg;

  // Ionicons still maps `logo-twitter` to the legacy bird; use FontAwesome6's
  // official `x-twitter` brand glyph so X renders consistently across the app.
  if (platform === "x") {
    return (
      <FontAwesome6
        name="x-twitter"
        size={Math.round(size * 0.92)}
        color={resolvedColor}
        brand
      />
    );
  }

  return (
    <Ionicons
      name={IONICON_PLATFORM_ICONS[platform]}
      size={size}
      color={resolvedColor}
    />
  );
}

export function PlatformBadge({ platform }: { platform: LibraryPlatform }) {
  const palette = platformColors[platform];
  const meta = PLATFORMS.find((p) => p.id === platform);

  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: palette.bg, borderColor: palette.border },
      ]}
    >
      <PlatformIcon platform={platform} size={12} color={palette.fg} />
      <Text style={[styles.label, { color: palette.fg }]}>
        {meta?.label ?? platform}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    lineHeight: 14,
  },
});
