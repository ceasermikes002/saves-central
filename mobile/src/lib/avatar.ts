import {
  ALL_AVATARS,
  PALETTES,
  renderAvatarSvg,
  resolveAvatar,
  type AvatarId,
  type AvatarPack,
  type AvatarShape,
  type AvatarVariant,
  type CompiledAvatar,
  type PaletteName,
} from "@winkfold/avatars/core";

export const WINKFOLD_AVATAR_URI_PREFIX = "winkfold:v1?";
export const DEFAULT_AVATAR_VARIANT: AvatarVariant = "all";
export const DEFAULT_AVATAR_SHAPE: AvatarShape = "squircle";

export interface WinkfoldAvatarConfig {
  variant?: AvatarVariant;
  avatar?: AvatarId;
  colors?: PaletteName;
  shape?: AvatarShape;
}

export type ParsedUserAvatar =
  | { kind: "default" }
  | { kind: "winkfold"; config: WinkfoldAvatarConfig }
  | { kind: "url"; url: string };

/**
 * Matches the backend-validated pack list in `backend/src/account.rs` so saved
 * `winkfold:v1?...` URIs always pass server validation.
 */
export type SupportedAvatarPack =
  | "blocks"
  | "doodles"
  | "profiles"
  | "stamps"
  | "pixels"
  | "blots"
  | "bloom";

export const AVATAR_PACKS: readonly { id: SupportedAvatarPack; label: string }[] = [
  { id: "blocks", label: "Blocks" },
  { id: "doodles", label: "Doodles" },
  { id: "profiles", label: "Profiles" },
  { id: "stamps", label: "Stamps" },
  { id: "pixels", label: "Pixels" },
  { id: "blots", label: "Blots" },
  { id: "bloom", label: "Bloom" },
] as const;

export const AVATAR_PALETTES: readonly {
  id: PaletteName | "default";
  label: string;
  swatches: readonly string[];
}[] = [
  {
    id: "default",
    label: "Original",
    swatches: ["#F2B562", "#EE774D", "#92A1C6", "#A3B18A"],
  },
  { id: "sunny", label: "Sunny", swatches: PALETTES.sunny.slice(0, 4) },
  { id: "vivid", label: "Vivid", swatches: PALETTES.vivid.slice(0, 4) },
  { id: "pastel", label: "Pastel", swatches: PALETTES.pastel.slice(0, 4) },
  { id: "editorial", label: "Editorial", swatches: PALETTES.editorial.slice(0, 4) },
  { id: "ocean", label: "Ocean", swatches: PALETTES.ocean.slice(0, 4) },
  { id: "candy", label: "Candy", swatches: PALETTES.candy.slice(0, 4) },
  { id: "earth", label: "Earth", swatches: PALETTES.earth.slice(0, 4) },
  { id: "mono", label: "Mono", swatches: PALETTES.mono.slice(0, 4) },
  { id: "boring", label: "Classic", swatches: PALETTES.boring.slice(0, 4) },
] as const;

export const AVATAR_SHAPES: readonly { id: AvatarShape; label: string }[] = [
  { id: "squircle", label: "Squircle" },
  { id: "circle", label: "Circle" },
  { id: "square", label: "Square" },
  { id: "auto", label: "Original" },
] as const;

const VALID_PACK_SET = new Set<string>(AVATAR_PACKS.map((pack) => pack.id));
const VALID_VARIANT_SET = new Set<string>(["all", ...VALID_PACK_SET]);
const VALID_PALETTE_SET = new Set<string>(
  AVATAR_PALETTES.filter((p) => p.id !== "default").map((p) => p.id),
);
const VALID_SHAPE_SET = new Set<string>(AVATAR_SHAPES.map((shape) => shape.id));
const SUPPORTED_AVATARS: readonly CompiledAvatar[] = ALL_AVATARS.filter((item) =>
  VALID_PACK_SET.has(item.pack),
);
const VALID_AVATAR_ID_SET = new Set<string>(
  SUPPORTED_AVATARS.map((item) => item.id),
);

const AVATARS_BY_PACK: Record<SupportedAvatarPack, readonly CompiledAvatar[]> = {
  doodles: SUPPORTED_AVATARS.filter((item) => item.pack === "doodles"),
  blocks: SUPPORTED_AVATARS.filter((item) => item.pack === "blocks"),
  profiles: SUPPORTED_AVATARS.filter((item) => item.pack === "profiles"),
  bloom: SUPPORTED_AVATARS.filter((item) => item.pack === "bloom"),
  stamps: SUPPORTED_AVATARS.filter((item) => item.pack === "stamps"),
  pixels: SUPPORTED_AVATARS.filter((item) => item.pack === "pixels"),
  blots: SUPPORTED_AVATARS.filter((item) => item.pack === "blots"),
};

export function getAvatarsForPack(
  pack: SupportedAvatarPack,
): readonly CompiledAvatar[] {
  return AVATARS_BY_PACK[pack];
}

export function getUserAvatarSeed(user: {
  email?: string | null;
  name?: string | null;
}): string {
  const email = user.email?.trim().toLowerCase();
  if (email) return email;
  const name = user.name?.trim();
  if (name) return name;
  return "saves-central";
}

export function parseUserAvatarImage(
  image: string | null | undefined,
): ParsedUserAvatar {
  const trimmed = image?.trim();
  if (!trimmed) {
    return { kind: "default" };
  }

  if (trimmed.startsWith(WINKFOLD_AVATAR_URI_PREFIX)) {
    const query = trimmed.slice(WINKFOLD_AVATAR_URI_PREFIX.length);
    if (!query) return { kind: "default" };

    const config: WinkfoldAvatarConfig = {};
    const params = new URLSearchParams(query);

    const variant = params.get("variant");
    if (variant && VALID_VARIANT_SET.has(variant)) {
      config.variant = variant as AvatarVariant;
    }

    const avatar = params.get("avatar");
    if (avatar && VALID_AVATAR_ID_SET.has(avatar)) {
      config.avatar = avatar as AvatarId;
    }

    const colors = params.get("colors");
    if (colors && VALID_PALETTE_SET.has(colors)) {
      config.colors = colors as PaletteName;
    }

    const shape = params.get("shape");
    if (shape && VALID_SHAPE_SET.has(shape)) {
      config.shape = shape as AvatarShape;
    }

    if (!config.variant && !config.avatar && !config.colors && !config.shape) {
      return { kind: "default" };
    }

    return { kind: "winkfold", config };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return { kind: "url", url: parsed.toString() };
    }
  } catch {
    // Fall through to deterministic Winkfold avatar on unrecognized values.
  }

  return { kind: "default" };
}

export function serializeWinkfoldAvatarConfig(
  config: WinkfoldAvatarConfig | null | undefined,
): string | null {
  if (!config) return null;

  const parts: string[] = [];

  if (
    config.variant &&
    config.variant !== DEFAULT_AVATAR_VARIANT &&
    !config.avatar
  ) {
    parts.push(`variant=${config.variant}`);
  }
  if (config.avatar && VALID_AVATAR_ID_SET.has(config.avatar)) {
    parts.push(`avatar=${config.avatar}`);
  }
  if (config.colors && VALID_PALETTE_SET.has(config.colors)) {
    parts.push(`colors=${config.colors}`);
  }
  if (config.shape && config.shape !== DEFAULT_AVATAR_SHAPE) {
    parts.push(`shape=${config.shape}`);
  }

  if (parts.length === 0) {
    return null;
  }

  return `${WINKFOLD_AVATAR_URI_PREFIX}${parts.join("&")}`;
}

export function getEditableWinkfoldConfig(
  image: string | null | undefined,
): WinkfoldAvatarConfig {
  const parsed = parseUserAvatarImage(image);
  if (parsed.kind !== "winkfold") {
    return { shape: DEFAULT_AVATAR_SHAPE };
  }
  return {
    variant: parsed.config.variant,
    avatar: parsed.config.avatar,
    colors: parsed.config.colors,
    shape: parsed.config.shape ?? DEFAULT_AVATAR_SHAPE,
  };
}

export function resolveActiveAvatarMeta(
  user: { email?: string | null; name?: string | null; image?: string | null },
  overrideConfig?: WinkfoldAvatarConfig | null,
): { pack: SupportedAvatarPack; avatarId: AvatarId; characterName: string } {
  const effectiveConfig =
    overrideConfig !== undefined
      ? overrideConfig
      : (() => {
          const parsed = parseUserAvatarImage(user.image);
          return parsed.kind === "winkfold" ? parsed.config : null;
        })();

  const resolved = resolveAvatar({
    name: getUserAvatarSeed(user),
    variant: effectiveConfig?.variant ?? DEFAULT_AVATAR_VARIANT,
    avatar: effectiveConfig?.avatar,
    colors: effectiveConfig?.colors,
    shape: effectiveConfig?.shape ?? DEFAULT_AVATAR_SHAPE,
  });

  const resolvedPack: AvatarPack = resolved.pack;
  const pack: SupportedAvatarPack = VALID_PACK_SET.has(resolvedPack)
    ? (resolvedPack as SupportedAvatarPack)
    : "blocks";

  return {
    pack,
    avatarId: resolved.id as AvatarId,
    characterName: resolved.name,
  };
}

export function pickRandomAvatarConfig(
  current?: WinkfoldAvatarConfig | null,
): WinkfoldAvatarConfig {
  const candidates =
    SUPPORTED_AVATARS.length > 1 && current?.avatar
      ? SUPPORTED_AVATARS.filter((item) => item.id !== current.avatar)
      : SUPPORTED_AVATARS;
  const picked =
    candidates[Math.floor(Math.random() * candidates.length)] ??
    SUPPORTED_AVATARS[0];

  const paletteIds = AVATAR_PALETTES.filter((p) => p.id !== "default").map(
    (p) => p.id as PaletteName,
  );
  const paletteChoices: readonly (PaletteName | undefined)[] = [
    undefined,
    ...paletteIds,
  ];
  const pickedPalette =
    paletteChoices[Math.floor(Math.random() * paletteChoices.length)];

  return {
    avatar: picked?.id as AvatarId | undefined,
    colors: pickedPalette,
    shape: current?.shape ?? DEFAULT_AVATAR_SHAPE,
  };
}

/**
 * Generates a pure static SVG string for a user's Winkfold avatar (compatible
 * with `react-native-svg`'s `SvgXml` without DOM/CSS dependencies).
 */
export function buildUserAvatarSvg(
  user: { email?: string | null; name?: string | null; image?: string | null },
  size: number,
  overrideConfig?: WinkfoldAvatarConfig | null,
): string {
  const seed = getUserAvatarSeed(user);
  const parsed =
    overrideConfig !== undefined
      ? overrideConfig
        ? ({ kind: "winkfold", config: overrideConfig } as const)
        : ({ kind: "default" } as const)
      : parseUserAvatarImage(user.image);

  const config = parsed.kind === "winkfold" ? parsed.config : null;
  const shape = config?.shape ?? DEFAULT_AVATAR_SHAPE;
  const variant = config?.avatar
    ? undefined
    : (config?.variant ?? DEFAULT_AVATAR_VARIANT);

  return renderAvatarSvg({
    name: seed,
    variant,
    avatar: config?.avatar,
    colors: config?.colors,
    shape,
    size,
    motion: "off",
    embedStyles: false,
  });
}
