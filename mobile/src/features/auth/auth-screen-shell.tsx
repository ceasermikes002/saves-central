import React, { useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlatformIcon } from "@/components/platforms";
import { BrandMark } from "@/components/ui";
import {
  centeredFrameStyle,
  colors,
  fonts,
  hitSlop,
  motion,
  platformColors,
  spacing,
  useResponsiveLayout,
} from "@/theme";

const OUT_EXPO = Easing.bezier(...motion.easing.outExpo);

const CLUSTER_PLATFORMS = [
  "instagram",
  "x",
  "youtube",
  "pinterest",
  "tiktok",
] as const;

export interface AuthScreenShellProps {
  title: string;
  subtitle: string;
  /**
   * When set to `"login"` or `"signup"`, displays the top segmented switcher
   * inside the warm-ivory sheet so users can toggle seamlessly between flows.
   */
  activeMode?: "login" | "signup";
  /** Renders a native-sized back chevron in the top-left of the lime header. */
  showBackButton?: boolean;
  /** Optional custom back handler; defaults to `router.back()` or `/(auth)/login`. */
  onBackPress?: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Two-zone editorial authentication shell for Saves Central.
 *
 * Pairs a vibrant `#B4F81A` electric-lime top brand stage (seamlessly echoing
 * the launch splash curtain) with a full-bleed `#FFFDF8` warm-ivory sheet so
 * forms live directly on clean archival paper instead of a generic floating box.
 */
export function AuthScreenShell({
  title,
  subtitle,
  activeMode,
  showBackButton = false,
  onBackPress,
  children,
  footer,
}: AuthScreenShellProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();

  const sheetOpacity = useRef(new Animated.Value(0)).current;
  const sheetY = useRef(new Animated.Value(12)).current;

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (!active) return;
        if (reduced) {
          sheetY.setValue(0);
          Animated.timing(sheetOpacity, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }).start();
          return;
        }
        Animated.parallel([
          Animated.timing(sheetOpacity, {
            toValue: 1,
            duration: 280,
            easing: OUT_EXPO,
            useNativeDriver: true,
          }),
          Animated.timing(sheetY, {
            toValue: 0,
            duration: 320,
            easing: OUT_EXPO,
            useNativeDriver: true,
          }),
        ]).start();
      })
      .catch(() => {
        if (!active) return;
        sheetOpacity.setValue(1);
        sheetY.setValue(0);
      });
    return () => {
      active = false;
    };
  }, [sheetOpacity, sheetY]);

  const handleBack = () => {
    Haptics.selectionAsync().catch(() => {});
    if (onBackPress) {
      onBackPress();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(auth)/login");
    }
  };

  const handleModeSwitch = (target: "login" | "signup") => {
    if (target === activeMode) return;
    Haptics.selectionAsync().catch(() => {});
    router.replace(target === "login" ? "/(auth)/login" : "/(auth)/signup");
  };

  return (
    <View style={styles.root}>
      {/*
       * Split overscroll backing: electric lime above the fold, warm ivory
       * below, so rubber-band scrolling on iOS never reveals a mismatched band.
       */}
      <View pointerEvents="none" style={styles.bottomOverscrollFill} />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Top electric-lime brand stage */}
          <View
            style={[
              styles.heroStage,
              {
                paddingTop: Math.max(insets.top, 16) + 12,
                paddingLeft: Math.max(layout.horizontalPadding, insets.left),
                paddingRight: Math.max(layout.horizontalPadding, insets.right),
              },
            ]}
          >
            {/* Subtle top-right archival corner tick */}
            <View
              pointerEvents="none"
              style={[
                styles.heroCornerTick,
                { top: Math.max(insets.top, 16) + 6 },
              ]}
            />

            <View style={centeredFrameStyle(layout.authMaxWidth)}>
              <View style={styles.topBar}>
                {showBackButton ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back"
                    hitSlop={hitSlop}
                    onPress={handleBack}
                    style={({ pressed }) => [
                      styles.backButton,
                      pressed && styles.backButtonPressed,
                    ]}
                  >
                    <Ionicons name="arrow-back" size={20} color={colors.ink} />
                  </Pressable>
                ) : (
                  <View style={styles.brandRow}>
                    <BrandMark size={34} />
                    <Text style={styles.brandName}>Saves Central</Text>
                  </View>
                )}

                {showBackButton ? (
                  <View style={styles.brandCompact}>
                    <BrandMark size={28} />
                  </View>
                ) : (
                  <View style={styles.platformCluster} accessible={false}>
                    {CLUSTER_PLATFORMS.map((platform, index) => (
                      <View
                        key={platform}
                        style={[
                          styles.clusterChip,
                          index > 0 && styles.clusterChipOverlap,
                        ]}
                      >
                        <PlatformIcon
                          platform={platform}
                          size={12}
                          color={platformColors[platform].fg}
                        />
                      </View>
                    ))}
                  </View>
                )}
              </View>

              <View style={styles.heroCopy}>
                <Text maxFontSizeMultiplier={1.25} style={styles.heroTitle}>
                  {title}
                </Text>
                <Text maxFontSizeMultiplier={1.25} style={styles.heroSubtitle}>
                  {subtitle}
                </Text>
              </View>
            </View>
          </View>

          {/* Full-bleed warm-ivory editorial sheet */}
          <View
            style={[
              styles.sheet,
              {
                paddingLeft: Math.max(layout.horizontalPadding, insets.left),
                paddingRight: Math.max(layout.horizontalPadding, insets.right),
                paddingBottom: Math.max(insets.bottom, 20) + 16,
              },
            ]}
          >
            <View style={centeredFrameStyle(layout.authMaxWidth)}>
              {activeMode ? (
                <View
                  style={styles.segmentedTrack}
                  accessibilityRole="tablist"
                >
                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeMode === "login" }}
                    onPress={() => handleModeSwitch("login")}
                    style={[
                      styles.segmentedTab,
                      activeMode === "login" && styles.segmentedTabActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentedLabel,
                        activeMode === "login" && styles.segmentedLabelActive,
                      ]}
                    >
                      Sign in
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeMode === "signup" }}
                    onPress={() => handleModeSwitch("signup")}
                    style={[
                      styles.segmentedTab,
                      activeMode === "signup" && styles.segmentedTabActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentedLabel,
                        activeMode === "signup" && styles.segmentedLabelActive,
                      ]}
                    >
                      Create account
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              <Animated.View
                style={[
                  styles.formBody,
                  {
                    opacity: sheetOpacity,
                    transform: [{ translateY: sheetY }],
                  },
                ]}
              >
                {children}
              </Animated.View>

              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.accent,
  },
  bottomOverscrollFill: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "52%",
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  heroStage: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingBottom: 28,
    gap: 24,
  },
  heroCornerTick: {
    position: "absolute",
    right: 20,
    width: 12,
    height: 12,
    borderTopWidth: 1.25,
    borderRightWidth: 1.25,
    borderColor: "rgba(5, 4, 6, 0.16)",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(5, 4, 6, 0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  backButtonPressed: {
    backgroundColor: "rgba(5, 4, 6, 0.16)",
    transform: [{ scale: 0.96 }],
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  brandCompact: {
    alignItems: "center",
    justifyContent: "center",
  },
  brandName: {
    fontFamily: fonts.bold,
    fontSize: 17,
    letterSpacing: -0.45,
    color: colors.ink,
  },
  platformCluster: {
    flexDirection: "row",
    alignItems: "center",
  },
  clusterChip: {
    width: 28,
    height: 28,
    borderRadius: 9,
    borderCurve: "continuous",
    backgroundColor: colors.background,
    borderWidth: 1.5,
    borderColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  clusterChipOverlap: {
    marginLeft: -6,
  },
  heroCopy: {
    gap: 6,
  },
  heroTitle: {
    fontFamily: fonts.bold,
    fontSize: 32,
    lineHeight: 36,
    letterSpacing: -1.0,
    color: colors.ink,
  },
  heroSubtitle: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 21,
    color: "rgba(5, 4, 6, 0.72)",
    maxWidth: 320,
  },
  sheet: {
    flex: 1,
    backgroundColor: colors.background,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderCurve: "continuous",
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    gap: spacing.lg,
  },
  segmentedTrack: {
    flexDirection: "row",
    padding: 4,
    borderRadius: 14,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.line,
  },
  segmentedTab: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  segmentedTabActive: {
    backgroundColor: colors.surfaceElevated,
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  segmentedLabel: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.muted,
  },
  segmentedLabelActive: {
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
  formBody: {
    gap: spacing.md,
  },
  footer: {
    marginTop: "auto",
    paddingTop: spacing.md,
    alignItems: "center",
  },
});
