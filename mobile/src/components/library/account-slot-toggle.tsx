import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { colors, fonts, radii, spacing } from "@/theme";
import type { AccountSlot, PlatformAccount } from "@/types";

export interface AccountSlotToggleProps {
  value: AccountSlot;
  onChange: (next: AccountSlot) => void;
  mainLabel?: string;
  altLabel?: string;
  compact?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact segmented pill switching strictly between `Main` and `Alt` accounts.
 * Uses tactile ink-and-lime styling consistent with `PlatformFilterBar`.
 */
export function AccountSlotToggle({
  value,
  onChange,
  mainLabel = "Main",
  altLabel = "Alt",
  compact = false,
  disabled = false,
  style,
}: AccountSlotToggleProps) {
  const handlePress = (slot: AccountSlot) => {
    if (disabled || slot === value) return;
    Haptics.selectionAsync().catch(() => {});
    onChange(slot);
  };

  const options: ReadonlyArray<{ slot: AccountSlot; label: string }> = [
    { slot: "main", label: mainLabel.trim() || "Main" },
    { slot: "alt", label: altLabel.trim() || "Alt" },
  ];

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.track,
        compact && styles.trackCompact,
        disabled && styles.disabled,
        style,
      ]}
    >
      {options.map((option) => {
        const active = value === option.slot;
        return (
          <Pressable
            key={option.slot}
            accessibilityRole="tab"
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            onPress={() => handlePress(option.slot)}
            style={({ pressed }) => [
              styles.segment,
              compact && styles.segmentCompact,
              active && styles.segmentActive,
              pressed && !active && !disabled && styles.segmentPressed,
            ]}
          >
            {active ? <View style={styles.activeDot} /> : null}
            <Text
              style={[
                styles.segmentText,
                compact && styles.segmentTextCompact,
                active && styles.segmentTextActive,
              ]}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface PlatformAccountBarProps {
  accounts: readonly PlatformAccount[];
  activeSlot: AccountSlot;
  onSelectSlot: (slot: AccountSlot) => void;
  onAddAlt?: () => void;
  canAddAlt?: boolean;
  addingAlt?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Per-platform account selector bar used in Platform Settings, X Live Sync,
 * and Archive Import Sheet.
 *
 * Renders a `Main | Alt` segmented switcher once an `Alt` account exists, or
 * a single `Main` indicator paired with a Pro-aware `+ Add Alt` button.
 */
export function PlatformAccountBar({
  accounts,
  activeSlot,
  onSelectSlot,
  onAddAlt,
  canAddAlt = true,
  addingAlt = false,
  compact = false,
  style,
}: PlatformAccountBarProps) {
  const mainAccount = accounts.find((acc) => acc.slot === "main");
  const altAccount = accounts.find((acc) => acc.slot === "alt");
  const mainLabel = mainAccount?.label || "Main";

  if (altAccount) {
    return (
      <AccountSlotToggle
        value={activeSlot}
        onChange={onSelectSlot}
        mainLabel={mainLabel}
        altLabel={altAccount.label || "Alt"}
        compact={compact}
        style={style}
      />
    );
  }

  return (
    <View style={[styles.singleRow, style]}>
      <View
        style={[
          styles.mainStaticPill,
          compact && styles.mainStaticPillCompact,
        ]}
      >
        <View style={styles.activeDot} />
        <Text
          style={[
            styles.mainStaticText,
            compact && styles.segmentTextCompact,
          ]}
          numberOfLines={1}
        >
          {mainLabel}
        </Text>
      </View>

      {onAddAlt ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            canAddAlt
              ? "Add Alt account"
              : "Add Alt account (Saves Central Pro)"
          }
          disabled={addingAlt}
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            onAddAlt();
          }}
          style={({ pressed }) => [
            styles.addAltBtn,
            compact && styles.addAltBtnCompact,
            pressed && styles.addAltBtnPressed,
            addingAlt && styles.disabled,
          ]}
        >
          {addingAlt ? (
            <ActivityIndicator size="small" color={colors.ink} />
          ) : (
            <Ionicons name="add" size={14} color={colors.ink} />
          )}
          <Text
            style={[
              styles.addAltText,
              compact && styles.segmentTextCompact,
            ]}
          >
            Add Alt
          </Text>
          {!canAddAlt ? (
            <View style={styles.proMiniPill}>
              <Text style={styles.proMiniPillText}>PRO</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: 3,
    gap: 3,
  },
  trackCompact: {
    borderRadius: 10,
    padding: 2,
  },
  disabled: {
    opacity: 0.55,
  },
  segment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: 9,
    borderCurve: "continuous",
  },
  segmentCompact: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  segmentActive: {
    backgroundColor: colors.ink,
  },
  segmentPressed: {
    backgroundColor: colors.line,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  segmentText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.muted,
    flexShrink: 1,
  },
  segmentTextCompact: {
    fontSize: 12.5,
  },
  segmentTextActive: {
    fontFamily: fonts.semibold,
    color: colors.background,
  },
  singleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  mainStaticPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderCurve: "continuous",
    backgroundColor: colors.ink,
    flexShrink: 1,
  },
  mainStaticPillCompact: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  mainStaticText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.background,
    flexShrink: 1,
  },
  addAltBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceElevated,
  },
  addAltBtnCompact: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  addAltBtnPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  addAltText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.ink,
  },
  proMiniPill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  proMiniPillText: {
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.4,
    color: colors.ink,
  },
});
