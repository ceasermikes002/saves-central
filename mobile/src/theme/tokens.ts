/**
 * Design tokens for Saves Central mobile.
 *
 * Mirrors the web palette in `frontend/app/globals.css` (warm ivory paper,
 * crisp ink typography, electric lime accent) while keeping native mobile
 * spacing, hit targets, and elevation rules self-contained.
 */

export const colors = {
  background: "#FFFDF8",
  surface: "#FFFDF8",
  surfaceElevated: "#FFFFFF",
  surfaceSubtle: "#F2F2F0",
  ink: "#050406",
  inkSecondary: "#262528",
  muted: "#666662",
  mutedSoft: "#757570",
  line: "#E4E4E0",
  lineStrong: "#CFCFCA",
  accent: "#B4F81A",
  accentPressed: "#A5E713",
  accentTint: "#F4FDE0",
  destructive: "#B42318",
  destructiveTint: "#FEF2F2",
  success: "#157347",
  successTint: "#ECFDF3",
  overlay: "rgba(5, 4, 6, 0.42)",
} as const;

export const platformColors = {
  instagram: { bg: "#FDF2F8", fg: "#BE185D", border: "#FBCFE8" },
  x: { bg: "#F4F4F5", fg: "#050406", border: "#E4E4E7" },
  youtube: { bg: "#FEF2F2", fg: "#B91C1C", border: "#FECACA" },
  pinterest: { bg: "#FFF1F2", fg: "#BE123C", border: "#FECDD3" },
  tiktok: { bg: "#F0FDFA", fg: "#0F766E", border: "#CCFBF1" },
} as const;

export const fonts = {
  regular: "Outfit_400Regular",
  medium: "Outfit_500Medium",
  semibold: "Outfit_600SemiBold",
  bold: "Outfit_700Bold",
} as const;

export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const typography = {
  screenTitle: {
    fontFamily: fonts.bold,
    fontSize: 28,
    lineHeight: 33,
    letterSpacing: -0.6,
  },
  sectionTitle: {
    fontFamily: fonts.semibold,
    fontSize: 18,
    lineHeight: 23,
    letterSpacing: -0.3,
  },
  cardTitle: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    lineHeight: 21,
    letterSpacing: -0.2,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
  },
  bodyMedium: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 21,
  },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 18,
  },
  caption: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  micro: {
    fontFamily: fonts.medium,
    fontSize: 11,
    lineHeight: 15,
  },
} as const;

export const hitSlop = { top: 8, right: 8, bottom: 8, left: 8 } as const;

/**
 * Shared motion timings and easing curves matching the editorial feel of
 * `frontend/app/globals.css`. Keep routine transitions crisp; reserve the
 * focal duration for deliberate single-moment sequences like launch hand-off.
 */
export const motion = {
  duration: {
    instant: 120,
    fast: 200,
    normal: 320,
    focal: 560,
  },
  easing: {
    /** Confident exponential deceleration used for arrivals and reveals. */
    outExpo: [0.16, 1, 0.3, 1] as const,
    /** Editorial ease-out mirroring `cubic-bezier(0.22, 1, 0.36, 1)` on web. */
    editorial: [0.22, 1, 0.36, 1] as const,
  },
} as const;

/**
 * Ink-tinted elevation presets. Shadows always carry a deliberate vertical
 * offset and soft blur rather than zero-offset halos.
 */
export const shadows = {
  card: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  mark: {
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.11,
    shadowRadius: 20,
    elevation: 6,
  },
} as const;
