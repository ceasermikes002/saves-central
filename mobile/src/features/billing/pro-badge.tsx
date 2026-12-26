import React from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import { fonts, radii } from "@/theme";

export interface ProBadgeProps {
  /** Compact inline pill beside display names (`sm`) or standard pill for headers (`md`). */
  size?: "sm" | "md";
  /** Marks Founding Member / Early Adopter Pro accounts with a slightly warmer burnished rim. */
  earlyAdopter?: boolean;
  /** Optional text override (defaults to `"PRO"`). */
  label?: string;
  style?: StyleProp<ViewStyle>;
}

const OBSIDIAN = "#0E0D11";
const CHAMPAGNE_GOLD = "#F5D98E";
const GOLD_BORDER = "rgba(233, 196, 106, 0.56)";
const FOUNDING_BORDER = "rgba(245, 217, 142, 0.82)";
const SPECULAR_TOP = "rgba(255, 248, 225, 0.24)";

function ProDiamondIcon({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" fill="none">
      <Path
        d="M6 0.75L7.55 4.45L11.25 6L7.55 7.55L6 11.25L4.45 7.55L0.75 6L4.45 4.45L6 0.75Z"
        fill={CHAMPAGNE_GOLD}
      />
      <Path
        d="M6 2.55L6.82 5.18L9.45 6L6.82 6.82L6 9.45L5.18 6.82L2.55 6L5.18 5.18L6 2.55Z"
        fill="#FFF8E1"
        fillOpacity={0.45}
      />
    </Svg>
  );
}

/**
 * Bespoke Saves Central Pro medallion for native iOS & Android surfaces —
 * obsidian ink paired with warm champagne-gold foil emblem and hairline rim.
 */
export function ProBadge({
  size = "sm",
  earlyAdopter = false,
  label = "PRO",
  style,
}: ProBadgeProps): React.JSX.Element {
  const isCompact = size === "sm";
  const accessibilityLabel = earlyAdopter
    ? "Founding Pro member"
    : "Saves Central Pro";

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.badge,
        isCompact ? styles.badgeSm : styles.badgeMd,
        earlyAdopter && styles.badgeFounding,
        style,
      ]}
    >
      <View pointerEvents="none" style={styles.specularHairline} />
      <ProDiamondIcon size={isCompact ? 9 : 11} />
      <Text
        numberOfLines={1}
        style={[styles.label, isCompact ? styles.labelSm : styles.labelMd]}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * Micro obsidian-and-gold pip anchored to compact header avatars when the user is Pro.
 */
export function ProAvatarPip({
  earlyAdopter = false,
  style,
}: {
  earlyAdopter?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  return (
    <View
      pointerEvents="none"
      style={[
        styles.pip,
        earlyAdopter && styles.pipFounding,
        style,
      ]}
    >
      <ProDiamondIcon size={8} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    flexShrink: 0,
    backgroundColor: OBSIDIAN,
    borderWidth: 1,
    borderColor: GOLD_BORDER,
    borderRadius: radii.pill,
    overflow: "hidden",
    shadowColor: "#050406",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.14,
    shadowRadius: 2.5,
    elevation: 2,
  },
  badgeSm: {
    height: 18,
    paddingLeft: 5,
    paddingRight: 6,
    gap: 3,
  },
  badgeMd: {
    height: 23,
    paddingLeft: 7,
    paddingRight: 8.5,
    gap: 4.5,
  },
  badgeFounding: {
    borderColor: FOUNDING_BORDER,
  },
  specularHairline: {
    position: "absolute",
    top: 0,
    left: 6,
    right: 6,
    height: 1,
    backgroundColor: SPECULAR_TOP,
  },
  label: {
    fontFamily: fonts.bold,
    color: CHAMPAGNE_GOLD,
    includeFontPadding: false,
  },
  labelSm: {
    fontSize: 9.5,
    lineHeight: 11,
    letterSpacing: 0.85,
  },
  labelMd: {
    fontSize: 10.5,
    lineHeight: 12.5,
    letterSpacing: 0.95,
  },
  pip: {
    width: 15,
    height: 15,
    borderRadius: radii.pill,
    backgroundColor: OBSIDIAN,
    borderWidth: 1.5,
    borderColor: "#FFFDF8",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#050406",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  pipFounding: {
    borderColor: CHAMPAGNE_GOLD,
  },
});
