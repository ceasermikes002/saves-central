import React, { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { colors, radii, spacing } from "@/theme";

interface SkeletonCardProps {
  showMedia: boolean;
  opacity: Animated.Value;
}

function SkeletonCard({ showMedia, opacity }: SkeletonCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.authorBlock}>
          <Animated.View style={[styles.bar, styles.authorBar, { opacity }]} />
          <Animated.View style={[styles.bar, styles.handleBar, { opacity }]} />
        </View>
        <Animated.View style={[styles.badgeBar, { opacity }]} />
      </View>

      {showMedia ? (
        <Animated.View style={[styles.mediaBox, { opacity }]} />
      ) : null}

      <View style={styles.bodyLines}>
        <Animated.View style={[styles.bar, styles.titleBar, { opacity }]} />
        <Animated.View style={[styles.bar, styles.captionLineLong, { opacity }]} />
        <Animated.View style={[styles.bar, styles.captionLineShort, { opacity }]} />
      </View>

      <View style={styles.footerRow}>
        <Animated.View style={[styles.bar, styles.metaBar, { opacity }]} />
        <Animated.View style={[styles.moveBar, { opacity }]} />
      </View>
    </View>
  );
}

/**
 * Animated loading placeholder list matching `SavedPostCard` geometry so switching
 * platform pills feels immediate while the filtered page loads from the server.
 */
export function SavedPostSkeletonList({
  count = 4,
}: {
  count?: number;
}): React.JSX.Element {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => {
      animation.stop();
    };
  }, [pulse]);

  return (
    <View style={styles.list} accessibilityLabel="Loading saves">
      {Array.from({ length: count }, (_, idx) => (
        <SkeletonCard key={idx} showMedia={idx % 2 === 0} opacity={pulse} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.sm,
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  authorBlock: {
    flex: 1,
    gap: 6,
  },
  bar: {
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
  },
  authorBar: {
    width: "44%",
    height: 14,
  },
  handleBar: {
    width: "26%",
    height: 11,
  },
  badgeBar: {
    width: 72,
    height: 22,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  mediaBox: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSubtle,
  },
  bodyLines: {
    gap: 7,
  },
  titleBar: {
    width: "78%",
    height: 15,
  },
  captionLineLong: {
    width: "96%",
    height: 12,
  },
  captionLineShort: {
    width: "64%",
    height: 12,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  metaBar: {
    width: 112,
    height: 18,
    borderRadius: radii.pill,
  },
  moveBar: {
    width: 68,
    height: 26,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
});
