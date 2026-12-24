import { connection } from "next/server";
import { BACKEND_URL } from "../../../../../lib/server/backend-proxy";

/**
 * Same-origin Pinterest OAuth 2.0 callback proxy.
 *
 * Forwards query parameters to the Rust backend with `redirect: "manual"` so the backend's
 * 302 redirect back into `/library?view=pinterest` is delivered directly to the browser.
 */
export async function GET(request: Request) {
  await connection();

  const incomingUrl = new URL(request.url);
  const queryString = incomingUrl.search;
  const forwardHeaders = new Headers();
  const cookie = request.headers.get("cookie");
  if (cookie) {
    forwardHeaders.set("cookie", cookie);
  }
  const userAgent = request.headers.get("user-agent");
  if (userAgent) {
    forwardHeaders.set("user-agent", userAgent);
  }

  try {
    const upstream = await fetch(
      `${BACKEND_URL}/api/v1/integrations/pinterest/callback${queryString}`,
      {
        method: "GET",
        headers: forwardHeaders,
        redirect: "manual",
        cache: "no-store",
      },
    );

    if (upstream.status === 401) {
      const loginUrl = new URL("/login", incomingUrl.origin);
      loginUrl.searchParams.set("next", "/library?view=import&platform=pinterest");
      return Response.redirect(loginUrl, 302);
    }

    const location = upstream.headers.get("location");
    if (location && upstream.status >= 300 && upstream.status < 400) {
      const responseHeaders = new Headers({
        location,
        "cache-control": "private, no-store",
      });
      const setCookies = upstream.headers.getSetCookie?.() ?? [];
      for (const setCookie of setCookies) {
        responseHeaders.append("set-cookie", setCookie);
      }
      return new Response(null, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    const fallback = new URL("/library", incomingUrl.origin);
    fallback.searchParams.set("view", "import");
    fallback.searchParams.set("platform", "pinterest");
    fallback.searchParams.set(
      "pinterest_error",
      "Could not complete Pinterest authorization.",
    );
    return Response.redirect(fallback, 302);
  } catch (error) {
    console.error("Failed to reach backend Pinterest OAuth callback", error);
    const fallback = new URL("/library", incomingUrl.origin);
    fallback.searchParams.set("view", "import");
    fallback.searchParams.set("platform", "pinterest");
    fallback.searchParams.set(
      "pinterest_error",
      "The backend service is unavailable.",
    );
    return Response.redirect(fallback, 302);
  }
}
