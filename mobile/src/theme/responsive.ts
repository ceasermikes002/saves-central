import { useMemo } from "react";
import { useWindowDimensions, type ViewStyle } from "react-native";
import { spacing } from "./tokens";

/** Width thresholds (in density-independent points) for adaptive layouts. */
export const breakpoints = {
  /** iPad Mini portrait (744pt) and unfolded foldables. */
  tablet: 744,
  /** iPad landscape (1024pt+) and desktop-class windows. */
  wide: 1024,
} as const;

export interface ResponsiveLayout {
  width: number;
  height: number;
  isTablet: boolean;
  isWide: boolean;
  horizontalPadding: number;
  /** Max container width for multi-column feeds and collection grids. */
  feedMaxWidth: number;
  /** Max container width for single-column reading, forms, and settings. */
  readingMaxWidth: number;
  /** Max container width for authentication flows. */
  authMaxWidth: number;
  /** Max container width for bottom sheets and dialogs. */
  modalMaxWidth: number;
  /** Column count for full card lists (All Saves cards, Collections cards). */
  cardColumns: number;
  /** Column count for visual tile grids in All Saves and Collection Detail. */
  gridColumns: number;
  /** Column count for the folder grid in Collections. */
  collectionGridColumns: number;
}

/**
 * Computes responsive layout metrics from the current window dimensions.
 *
 * Updates automatically on device rotation, iPad Split View / Slide Over
 * resizing, and foldable posture changes.
 */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();

  return useMemo<ResponsiveLayout>(() => {
    const isWide = width >= breakpoints.wide;
    const isTablet = width >= breakpoints.tablet;

    return {
      width,
      height,
      isTablet,
      isWide,
      horizontalPadding: isWide
        ? spacing.xxl
        : isTablet
          ? spacing.xl
          : spacing.md,
      feedMaxWidth: 1120,
      readingMaxWidth: 720,
      authMaxWidth: 480,
      modalMaxWidth: 540,
      cardColumns: isTablet ? 2 : 1,
      gridColumns: isWide ? 4 : isTablet ? 3 : 2,
      collectionGridColumns: isWide ? 4 : isTablet ? 3 : 2,
    };
  }, [width, height]);
}

/**
 * Returns a full-width centered container style capped at `maxWidth`.
 *
 * Safe to apply to regular `View`s, modal sheets, and `ScrollView` / `FlatList`
 * `contentContainerStyle` props so wide tablet viewports maintain comfortable
 * line lengths while phones remain full-bleed.
 */
export function centeredFrameStyle(maxWidth: number): ViewStyle {
  return {
    width: "100%",
    maxWidth,
    alignSelf: "center",
  };
}
