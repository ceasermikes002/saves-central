import { connection } from "next/server";
import { BACKEND_URL } from "../../../../../lib/server/backend-proxy";

/**
 * Initiates Pinterest OAuth 2.0 on the Rust backend, passing the current origin's callback URI
 * so localhost, Vercel preview branches, and production `saves-central.xyz` all round-trip
 * cleanly back to the same origin where the user's session cookie lives.
 */
export async function POST(request: Request) {
  await connection();

  const incomingUrl = new URL(request.url);
  const forwardHeaders = new Headers({
    accept: "application/json",
    "content-type": "application/json",
  });
  const cookie = request.headers.get("cookie");
  if (cookie) {
    forwardHeaders.set("cookie", cookie);
  }
  const authorization = request.headers.get("authorization");
  if (authorization) {
    forwardHeaders.set("authorization", authorization);
  }

  let bodyObj: Record<string, unknown> = {};
  try {
    const rawText = await request.text();
    if (rawText.trim()) {
      const parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        bodyObj = parsed as Record<string, unknown>;
      }
    }
  } catch {
    // Default to web client payload when body is empty or non-JSON.
  }

  if (!bodyObj.client) {
    bodyObj.client = "web";
  }
  if (bodyObj.client === "web" && !bodyObj.redirect_uri) {
    bodyObj.redirect_uri = `${incomingUrl.origin}/api/v1/integrations/pinterest/callback`;
  }

  try {
    const upstream = await fetch(
      `${BACKEND_URL}/api/v1/integrations/pinterest/connect`,
      {
        method: "POST",
        headers: forwardHeaders,
        body: JSON.stringify(bodyObj),
        cache: "no-store",
      },
    );

    const responseText = await upstream.text();
    const responseHeaders = new Headers({
      "cache-control": "private, no-store",
      "content-type":
        upstream.headers.get("content-type") ?? "application/json",
    });
    return new Response(responseText, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("Failed to reach backend Pinterest connect endpoint", error);
    return Response.json(
      { error: "The Pinterest integration service is unavailable." },
      { status: 502 },
    );
  }
}
