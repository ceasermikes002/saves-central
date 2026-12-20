import type { PlatformId } from "../../platforms/platform-registry";

interface PlatformIconProps {
  platform: PlatformId;
  className?: string;
}

export function PlatformIcon({ platform, className }: PlatformIconProps) {
  const classes = className ? `platform-icon ${className}` : "platform-icon";

  if (platform === "instagram") {
    return (
      <svg
        className={`${classes} platform-icon-instagram`}
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
      >
        <rect x="3.25" y="3.25" width="17.5" height="17.5" rx="5.25" />
        <circle cx="12" cy="12" r="4.1" />
        <circle className="icon-dot" cx="17.6" cy="6.5" r="1.15" />
      </svg>
    );
  }

  if (platform === "youtube") {
    return (
      <svg
        className={`${classes} platform-icon-youtube`}
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
      >
        <rect x="2.75" y="5.25" width="18.5" height="13.5" rx="4.25" />
        <path className="icon-dot" d="M10 9.15 15.6 12 10 14.85V9.15Z" />
      </svg>
    );
  }

  if (platform === "pinterest") {
    return (
      <svg
        className={`${classes} platform-icon-pinterest`}
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
      >
        <path d="M12.2 3C7.25 3 4.5 6.3 4.5 9.85c0 1.75.95 3.9 2.45 4.6.23.1.35.06.41-.16.04-.17.26-1.03.36-1.43.03-.13.02-.24-.09-.36-.49-.58-.88-1.64-.88-2.63 0-2.54 1.94-4.99 5.24-4.99 2.86 0 4.86 1.94 4.86 4.71 0 3.14-1.59 5.32-3.66 5.32-1.14 0-2-.94-1.73-2.1.33-1.39.97-2.89.97-3.89 0-.9-.48-1.65-1.48-1.65-1.17 0-2.12 1.21-2.12 2.84 0 1.03.35 1.73.35 1.73s-1.16 4.92-1.37 5.83c-.36 1.54-.04 3.74.02 3.94.02.1.14.13.2.05.1-.13 1.32-1.92 1.68-3.32.13-.51.67-2.58.67-2.58.36.68 1.39 1.25 2.49 1.25 3.28 0 5.64-3.02 5.64-6.77C19.51 5.98 16.58 3 12.2 3Z" />
      </svg>
    );
  }

  if (platform === "tiktok") {
    return (
      <svg
        className={`${classes} platform-icon-tiktok`}
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
      >
        <path d="M15.2 3.5c.35 2.22 1.6 3.84 3.8 4.55v3.4a9.5 9.5 0 0 1-3.8-1.28v5.68a5.78 5.78 0 1 1-5.78-5.78c.43 0 .85.05 1.25.14v3.53a2.42 2.42 0 1 0 1.18 2.08V3.5h3.35Z" />
      </svg>
    );
  }

  return (
    <svg
      className={`${classes} platform-icon-x`}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
    >
      <path d="M18.9 3H21l-6.9 7.9L22.2 21h-6.4l-5-6.5L5.1 21H3l7.4-8.5L2.5 3h6.6l4.5 6L18.9 3Zm-1.1 16.2H19L7 4.7H5.7l12.1 14.5Z" />
    </svg>
  );
}
