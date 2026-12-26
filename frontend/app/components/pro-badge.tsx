"use client";

export interface ProBadgeProps {
  /** Compact inline pill for sidebar/account chips (`sm`) or standard pill for headers (`md`). */
  size?: "sm" | "md";
  /** Highlights early-adopter / Founding Member Pro accounts with a tailored tooltip & subtle rim. */
  earlyAdopter?: boolean;
  /** Optional text override (defaults to `"PRO"`). */
  label?: string;
  className?: string;
}

/**
 * Faceted 4-point archival hallmark diamond rendered inside `<ProBadge />` and `<ProAvatarPip />`.
 * Drawn as crisp geometric facets so it stays razor-sharp at 9–12px on retina and standard displays.
 */
function ProDiamondMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      fill="none"
      className={className}
    >
      <path
        d="M6 0.75L7.55 4.45L11.25 6L7.55 7.55L6 11.25L4.45 7.55L0.75 6L4.45 4.45L6 0.75Z"
        fill="currentColor"
      />
      <path
        d="M6 2.55L6.82 5.18L9.45 6L6.82 6.82L6 9.45L5.18 6.82L2.55 6L5.18 5.18L6 2.55Z"
        fill="#FFF8E1"
        fillOpacity="0.45"
      />
    </svg>
  );
}

/**
 * Bespoke Saves Central Pro medallion — deep obsidian ink paired with warm champagne gold
 * foil ink and a specular hairline edge that harmonizes with Saves Central's ivory paper palette.
 */
export function ProBadge({
  size = "sm",
  earlyAdopter = false,
  label = "PRO",
  className,
}: ProBadgeProps) {
  const title = earlyAdopter
    ? "Founding Pro — Early supporter"
    : "Saves Central Pro";

  const classes = [
    "pro-badge",
    `is-${size}`,
    earlyAdopter ? "is-founding" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} title={title} aria-label={title}>
      <ProDiamondMark className="pro-badge-mark" />
      <span className="pro-badge-label">{label}</span>
    </span>
  );
}

/**
 * Micro obsidian-and-gold pip anchored to avatars in space-constrained surfaces
 * (collapsed sidebar and mobile-web topbar) when the user is on Pro.
 */
export function ProAvatarPip({
  earlyAdopter = false,
  className,
}: {
  earlyAdopter?: boolean;
  className?: string;
}) {
  const title = earlyAdopter
    ? "Founding Pro — Early supporter"
    : "Saves Central Pro";

  return (
    <span
      className={`pro-avatar-pip${earlyAdopter ? " is-founding" : ""}${className ? ` ${className}` : ""}`}
      title={title}
      aria-hidden="true"
    >
      <ProDiamondMark className="pro-avatar-pip-mark" />
    </span>
  );
}
