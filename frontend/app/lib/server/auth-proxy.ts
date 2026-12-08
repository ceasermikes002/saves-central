import { SESSION_COOKIE_NAME } from "../auth-redirect";
import { isRecord } from "../saved-library-api";

/**
 * Checks whether the upstream `rs-auth` response issued a fresh session cookie.
 */
export function hasSessionCookie(headers: Headers): boolean {
  const cookies = headers.getSetCookie?.() ?? [];
  return cookies.some((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`));
}

/**
 * Augments a successful JSON auth proxy response with derived session-cookie flags while
 * preserving every `Set-Cookie` header and response status.
 */
export async function annotateAuthResponse(
  upstream: Response,
  buildExtra: (hasSession: boolean) => Record<string, boolean>,
): Promise<Response> {
  if (!upstream.ok) {
    return upstream;
  }

  const rawBody = await upstream.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return rebuildResponse(upstream, rawBody);
  }

  if (!isRecord(parsed)) {
    return rebuildResponse(upstream, rawBody);
  }

  const annotated = {
    ...parsed,
    ...buildExtra(hasSessionCookie(upstream.headers)),
  };
  return rebuildResponse(upstream, JSON.stringify(annotated));
}

function rebuildResponse(source: Response, body: string): Response {
  const headers = new Headers();
  source.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie" && key.toLowerCase() !== "content-length") {
      headers.set(key, value);
    }
  });
  for (const cookie of source.headers.getSetCookie?.() ?? []) {
    headers.append("set-cookie", cookie);
  }
  return new Response(body, {
    status: source.status,
    headers,
  });
}
