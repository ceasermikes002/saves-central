import { NextResponse, type NextRequest } from "next/server";
import {
  buildLoginRedirectPath,
  resolveSafeNextPath,
  SESSION_COOKIE_NAME,
} from "./app/lib/auth-redirect";

const BACKEND_URL = (
  process.env.BACKEND_URL?.trim() || "http://localhost:8080"
).replace(/\/+$/, "");
const PROTECTED_PREFIXES = ["/library"];
const AUTH_ROUTES = new Set(["/login", "/signup"]);

type SessionCheck = "valid" | "invalid" | "unavailable";

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

async function verifySessionWithBackend(
  cookieHeader: string,
): Promise<SessionCheck> {
  try {
    const response = await fetch(`${BACKEND_URL}/api/v1/auth/session`, {
      method: "GET",
      headers: { cookie: cookieHeader },
      cache: "no-store",
    });
    if (response.ok) return "valid";
    if (response.status === 401) return "invalid";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

/**
 * Enforces route-level authentication at the Next.js request boundary before pages render:
 * - Unauthenticated requests to protected routes redirect immediately to `/login`.
 * - Authenticated requests to `/login` or `/signup` redirect immediately to the library.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME);
  const cookieHeader = request.headers.get("cookie") ?? "";

  if (isProtectedPath(pathname)) {
    const loginPath = buildLoginRedirectPath(pathname, search);

    if (!sessionCookie) {
      return NextResponse.redirect(new URL(loginPath, request.url));
    }

    const status = await verifySessionWithBackend(cookieHeader);
    if (status === "invalid") {
      const response = NextResponse.redirect(new URL(loginPath, request.url));
      response.cookies.delete(SESSION_COOKIE_NAME);
      return response;
    }

    return NextResponse.next();
  }

  if (AUTH_ROUTES.has(pathname)) {
    if (!sessionCookie) {
      return NextResponse.next();
    }

    const status = await verifySessionWithBackend(cookieHeader);
    if (status === "valid") {
      const nextTarget = resolveSafeNextPath(
        request.nextUrl.searchParams.get("next"),
      );
      return NextResponse.redirect(new URL(nextTarget, request.url));
    }

    if (status === "invalid") {
      const response = NextResponse.next();
      response.cookies.delete(SESSION_COOKIE_NAME);
      return response;
    }

    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/library/:path*", "/login", "/signup"],
};
