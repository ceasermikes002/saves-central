import { isRecord } from "../../../../lib/saved-library-api";
import { annotateAuthResponse } from "../../../../lib/server/auth-proxy";
import { proxyToBackend } from "../../../../lib/server/backend-proxy";

/**
 * Verifies a single-use email verification token via POST so prefetchers and link scanners
 * cannot accidentally consume the token and raw tokens stay out of server URL logs.
 */
export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid verification request." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  const token =
    isRecord(payload) && typeof payload.token === "string"
      ? payload.token.trim()
      : "";
  if (!token) {
    return Response.json(
      { error: "Verification token is missing." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  const response = await proxyToBackend(
    request,
    `/api/v1/auth/verify/${encodeURIComponent(token)}`,
    {
      method: "GET",
      unavailableMessage: "The authentication backend is unavailable.",
    },
  );

  return annotateAuthResponse(response, (hasSession) => ({
    signed_in: hasSession,
  }));
}
