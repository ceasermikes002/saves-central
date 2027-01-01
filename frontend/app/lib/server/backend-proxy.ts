import { connection } from "next/server";

export const BACKEND_URL = (
  process.env.BACKEND_URL?.trim() || "http://localhost:8080"
).replace(/\/+$/, "");

type ProxyInit = {
  method?: string;
  body?: BodyInit | null;
  extraHeaders?: Record<string, string>;
  duplex?: "half";
  unavailableMessage?: string;
};

/**
 * Extracts an allowlisted set of non-empty query parameters from an incoming Next.js
 * request and formats them as a query-string suffix (`""` or `"?a=1&b=2"`).
 */
export function buildForwardedQuery(
  request: Request,
  allowedKeys: readonly string[],
  defaults?: Record<string, string>,
): string {
  const incoming = new URL(request.url).searchParams;
  const forwarded = new URLSearchParams();
  if (defaults) {
    for (const [key, value] of Object.entries(defaults)) {
      forwarded.set(key, value);
    }
  }
  for (const key of allowedKeys) {
    const value = incoming.get(key);
    if (value !== null && value !== "") {
      forwarded.set(key, value);
    }
  }
  const encoded = forwarded.toString();
  return encoded ? `?${encoded}` : "";
}

/**
 * Forwards an incoming Next.js route-handler request to the Rust Axum backend while preserving
 * authentication cookies (`Cookie` in, all `Set-Cookie` headers out) and client metadata.
 */
export async function proxyToBackend(
  request: Request,
  backendPath: string,
  init: ProxyInit = {},
): Promise<Response> {
  await connection();

  const forwardHeaders = new Headers();
  const cookie = request.headers.get("cookie");
  if (cookie) {
    forwardHeaders.set("cookie", cookie);
  }
  const userAgent = request.headers.get("user-agent");
  if (userAgent) {
    forwardHeaders.set("user-agent", userAgent);
  }
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    forwardHeaders.set("x-forwarded-for", forwardedFor);
  }
  const contentType = request.headers.get("content-type");
  if (contentType && init.body !== undefined) {
    forwardHeaders.set("content-type", contentType);
  }
  if (init.extraHeaders) {
    for (const [key, value] of Object.entries(init.extraHeaders)) {
      forwardHeaders.set(key, value);
    }
  }

  try {
    const fetchInit: RequestInit & { duplex?: "half" } = {
      method: init.method ?? request.method,
      headers: forwardHeaders,
      cache: "no-store",
    };
    if (init.body !== undefined) {
      fetchInit.body = init.body;
    }
    if (init.duplex) {
      fetchInit.duplex = init.duplex;
    }

    const upstream = await fetch(`${BACKEND_URL}${backendPath}`, fetchInit);
    const body = await upstream.text();

    const responseHeaders = new Headers({
      "content-type":
        upstream.headers.get("content-type") ?? "application/json",
      "cache-control": "private, no-store",
    });

    // Forward every Set-Cookie header individually so signed session cookies survive the proxy.
    const setCookies = upstream.headers.getSetCookie?.() ?? [];
    for (const setCookie of setCookies) {
      responseHeaders.append("set-cookie", setCookie);
    }

    return new Response(body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error(`Failed to reach backend at ${backendPath}`, error);
    return Response.json(
      { error: init.unavailableMessage ?? "The backend service is unavailable." },
      { status: 502, headers: { "cache-control": "private, no-store" } },
    );
  }
}
