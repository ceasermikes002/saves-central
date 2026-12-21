import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { AuthUser } from "../auth-api";
import { SESSION_COOKIE_NAME } from "../auth-redirect";
import { isRecord } from "../saved-library-api";
import { BACKEND_URL } from "./backend-proxy";

export type ServerSessionResult =
  | { status: "authenticated"; user: AuthUser }
  | { status: "unauthenticated" }
  | { status: "unavailable"; message: string };

/**
 * Verifies the incoming request's `rs-auth` session cookie directly against the Rust backend
 * inside a Server Component so protected routes enforce auth before rendering any workspace UI.
 *
 * Calls `connection()` before reading cookies or fetching so Next.js 16.5 partial prefetching
 * defers live session verification to the dynamic request stage instead of executing `fetch()`
 * (and its internal `Date.now()` instrumentation) inside a runtime prerender shell.
 */
export const getServerSession = cache(async (): Promise<ServerSessionResult> => {
  await connection();
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);
  if (!sessionCookie) {
    return { status: "unauthenticated" };
  }

  try {
    const response = await fetch(`${BACKEND_URL}/api/v1/auth/session`, {
      method: "GET",
      headers: {
        cookie: `${sessionCookie.name}=${sessionCookie.value}`,
      },
      cache: "no-store",
    });

    if (response.status === 401) {
      return { status: "unauthenticated" };
    }

    if (!response.ok) {
      return {
        status: "unavailable",
        message: `Authentication check failed (${response.status}).`,
      };
    }

    const data: unknown = await response.json();
    if (
      !isRecord(data) ||
      !isRecord(data.user) ||
      typeof data.user.id !== "number" ||
      typeof data.user.email !== "string"
    ) {
      return {
        status: "unavailable",
        message: "The session response from the backend was invalid.",
      };
    }

    return {
      status: "authenticated",
      user: {
        id: data.user.id,
        email: data.user.email,
        name: typeof data.user.name === "string" ? data.user.name : null,
        image: typeof data.user.image === "string" ? data.user.image : null,
        emailVerifiedAt:
          typeof data.user.email_verified_at === "string"
            ? data.user.email_verified_at
            : null,
      },
    };
  } catch {
    return {
      status: "unavailable",
      message: "Could not reach the backend server. Make sure it is running and try again.",
    };
  }
});
