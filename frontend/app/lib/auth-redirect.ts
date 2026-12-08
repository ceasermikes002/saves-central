/** Cookie name used by `rs-auth` for signed session tokens. */
export const SESSION_COOKIE_NAME = "rs_auth_session";

/** Validates an internal redirect target to prevent open-redirect vulnerabilities. */
export function resolveSafeNextPath(raw: string | null): string {
  if (!raw) return "/library";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/library";
  }
  return trimmed;
}

/** Builds a `/login` URL that preserves the requested destination when it isn't the default `/library`. */
export function buildLoginRedirectPath(pathname: string, search: string): string {
  const fullPath = `${pathname}${search}`;
  if (fullPath === "/library") {
    return "/login";
  }
  return `/login?next=${encodeURIComponent(fullPath)}`;
}
