"use client";

import { useRouter } from "next/navigation";

interface BackNavButtonProps {
  /** Safe in-app destination used when there is no same-origin browser history to step back to. */
  fallbackHref: string;
  label?: string;
  className?: string;
}

function BackArrowIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M10 3.5 5.5 8l4.5 4.5" />
      <path d="M5.75 8h7" />
    </svg>
  );
}

/**
 * Determines whether `router.back()` can safely return to a previous page inside Saves Central
 * rather than exiting to an external referrer (e.g. a search engine or X link) or doing nothing
 * in a freshly opened tab.
 */
function canStepBackInApp(): boolean {
  if (typeof window === "undefined" || window.history.length <= 1) {
    return false;
  }

  // If the current URL differs from the initial document load URL, at least one
  // client-side Next.js navigation has occurred inside the app.
  const navEntry = performance.getEntriesByType("navigation")[0];
  if (navEntry && navEntry.name && navEntry.name !== window.location.href) {
    return true;
  }

  // Otherwise (hard navigation or first load), only step back if the referrer is same-origin.
  if (!document.referrer) {
    return false;
  }
  try {
    return new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Minimal back navigation button for standalone pages (guides, auth flows) that sit outside
 * the workspace sidebar. Steps back cleanly via history when coming from inside the app, and
 * falls back to `fallbackHref` for direct landings or external referrers.
 */
export function BackNavButton({
  fallbackHref,
  label = "Back",
  className,
}: BackNavButtonProps) {
  const router = useRouter();

  const handleBack = () => {
    if (canStepBackInApp()) {
      router.back();
      return;
    }
    router.push(fallbackHref);
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      className={className ? `back-nav-button ${className}` : "back-nav-button"}
    >
      <BackArrowIcon />
      <span>{label}</span>
    </button>
  );
}
