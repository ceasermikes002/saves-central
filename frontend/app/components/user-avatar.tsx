"use client";

import Avatar, { type AvatarMotion } from "@winkfold/avatars";
import type { AuthUser } from "../lib/auth-api";
import {
  DEFAULT_AVATAR_SHAPE,
  DEFAULT_AVATAR_VARIANT,
  getUserAvatarSeed,
  parseUserAvatarImage,
  type WinkfoldAvatarConfig,
} from "../lib/avatar";

export interface UserAvatarProps {
  user: Pick<AuthUser, "email" | "name" | "image">;
  size?: number;
  interactive?: boolean;
  motion?: AvatarMotion;
  /** Optional unsaved configuration to preview live before persisting to the user profile. */
  overrideConfig?: WinkfoldAvatarConfig | null;
  className?: string;
  label?: string;
}

/**
 * Renders a user's profile avatar via `@winkfold/avatars`.
 *
 * Uses the user's saved Winkfold customization when present, falls back to an HTTPS photo
 * with automatic Winkfold SVG fallback if `users.image` holds an external image URL, or
 * deterministically derives an avatar from the user's email otherwise.
 */
export function UserAvatar({
  user,
  size = 40,
  interactive = false,
  motion = "auto",
  overrideConfig,
  className,
  label,
}: UserAvatarProps) {
  const seed = getUserAvatarSeed(user);
  const parsed =
    overrideConfig !== undefined
      ? overrideConfig
        ? ({ kind: "winkfold", config: overrideConfig } as const)
        : ({ kind: "default" } as const)
      : parseUserAvatarImage(user.image);

  const config = parsed.kind === "winkfold" ? parsed.config : null;
  const externalSrc = parsed.kind === "url" ? parsed.url : undefined;
  const shape = config?.shape ?? DEFAULT_AVATAR_SHAPE;
  const variant = config?.avatar
    ? undefined
    : (config?.variant ?? DEFAULT_AVATAR_VARIANT);

  return (
    <Avatar
      name={seed}
      src={externalSrc}
      variant={variant}
      avatar={config?.avatar}
      colors={config?.colors}
      shape={shape}
      size={size}
      motion={motion}
      interactive={interactive}
      aria-label={label}
      className={className}
    />
  );
}
