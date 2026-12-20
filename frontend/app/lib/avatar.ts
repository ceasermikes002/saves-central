import {
  ALL_AVATARS,
  PALETTES,
  resolveAvatar,
  type AvatarId,
  type AvatarPack,
  type AvatarShape,
  type AvatarVariant,
  type CompiledAvatar,
  type PaletteName,
} from "@winkfold/avatars";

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

export const AVATAR_PACKS: readonly { id: AvatarPack; label: string }[] = [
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
const VALID_PALETTE_SET = new Set<string>(Object.keys(PALETTES));
const VALID_SHAPE_SET = new Set<string>(AVATAR_SHAPES.map((shape) => shape.id));
const VALID_AVATAR_ID_SET = new Set<string>(ALL_AVATARS.map((item) => item.id));

const AVATARS_BY_PACK: Record<AvatarPack, readonly CompiledAvatar[]> = {
  doodles: ALL_AVATARS.filter((item) => item.pack === "doodles"),
  blocks: ALL_AVATARS.filter((item) => item.pack === "blocks"),
  profiles: ALL_AVATARS.filter((item) => item.pack === "profiles"),
  bloom: ALL_AVATARS.filter((item) => item.pack === "bloom"),
  stamps: ALL_AVATARS.filter((item) => item.pack === "stamps"),
  pixels: ALL_AVATARS.filter((item) => item.pack === "pixels"),
  blots: ALL_AVATARS.filter((item) => item.pack === "blots"),
};

/** Returns all Winkfold avatars belonging to a given pack. */
export function getAvatarsForPack(pack: AvatarPack): readonly CompiledAvatar[] {
  return AVATARS_BY_PACK[pack];
}

/**
 * Derives a deterministic Winkfold seed for a user.
 * Prefers the normalized email so editing a display name does not unexpectedly change the avatar.
 */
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

/** Parses `users.image` into a Winkfold configuration, external HTTPS photo URL, or default state. */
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

    if (
      !config.variant &&
      !config.avatar &&
      !config.colors &&
      !config.shape
    ) {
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
    // Fall through to default deterministic avatar on unrecognized values.
  }

  return { kind: "default" };
}

/**
 * Serializes a Winkfold avatar config into the canonical `winkfold:v1?...` URI expected by the
 * backend validator, or returns `null` when all fields match the implicit default.
 */
export function serializeWinkfoldAvatarConfig(
  config: WinkfoldAvatarConfig | null | undefined,
): string | null {
  if (!config) return null;

  const parts: string[] = [];

  if (config.variant && config.variant !== DEFAULT_AVATAR_VARIANT && !config.avatar) {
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

/** Extracts the editable Winkfold config from a persisted `users.image` value. */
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

/** Resolves the pack and character ID currently rendered for a user (useful for picker defaults). */
export function resolveActiveAvatarMeta(
  user: { email?: string | null; name?: string | null; image?: string | null },
  overrideConfig?: WinkfoldAvatarConfig | null,
): { pack: AvatarPack; avatarId: AvatarId; characterName: string } {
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

  return {
    pack: resolved.pack,
    avatarId: resolved.id as AvatarId,
    characterName: resolved.name,
  };
}

/** Returns a random Winkfold avatar configuration while preserving the current frame shape. */
export function pickRandomAvatarConfig(
  current?: WinkfoldAvatarConfig | null,
): WinkfoldAvatarConfig {
  const candidates =
    ALL_AVATARS.length > 1 && current?.avatar
      ? ALL_AVATARS.filter((item) => item.id !== current.avatar)
      : ALL_AVATARS;
  const picked = candidates[Math.floor(Math.random() * candidates.length)];

  const paletteChoices: readonly (PaletteName | undefined)[] = [
    undefined,
    ...(Object.keys(PALETTES) as PaletteName[]),
  ];
  const pickedPalette =
    paletteChoices[Math.floor(Math.random() * paletteChoices.length)];

  return {
    avatar: picked.id as AvatarId,
    colors: pickedPalette,
    shape: current?.shape ?? DEFAULT_AVATAR_SHAPE,
  };
}
