import { proxyToBackend } from "../../../../lib/server/backend-proxy";

const POLAR_WEBHOOK_HEADERS = [
  "webhook-id",
  "webhook-timestamp",
  "webhook-signature",
] as const;

/**
 * Raw-body passthrough proxy for Polar Standard Webhooks (`POST /api/v1/webhooks/polar`).
 *
 * Reads the request as raw bytes (`arrayBuffer`) so HMAC-SHA256 signature verification on the
 * Rust backend sees the exact payload delivered by Polar (whether routed through `saves-central.xyz`
 * or `polar webhook listen` in local development).
 */
export async function POST(request: Request) {
  const rawBody = await request.arrayBuffer();
  const extraHeaders: Record<string, string> = {};

  for (const headerName of POLAR_WEBHOOK_HEADERS) {
    const value = request.headers.get(headerName);
    if (value) {
      extraHeaders[headerName] = value;
    }
  }

  return proxyToBackend(request, "/api/v1/webhooks/polar", {
    method: "POST",
    body: rawBody,
    extraHeaders,
    unavailableMessage: "The billing webhook service is unavailable.",
  });
}
