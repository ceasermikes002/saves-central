import { proxyToBackend } from "../../../../lib/server/backend-proxy";

const REVENUECAT_WEBHOOK_HEADERS = [
  "authorization",
  "x-revenuecat-webhook-signature",
] as const;

/**
 * Raw-body passthrough proxy for RevenueCat webhooks (`POST /api/v1/webhooks/revenuecat`).
 *
 * Preserves the exact raw payload bytes and RevenueCat authentication/HMAC headers for
 * verification by the Rust backend.
 */
export async function POST(request: Request) {
  const rawBody = await request.arrayBuffer();
  const extraHeaders: Record<string, string> = {};

  for (const headerName of REVENUECAT_WEBHOOK_HEADERS) {
    const value = request.headers.get(headerName);
    if (value) {
      extraHeaders[headerName] = value;
    }
  }

  return proxyToBackend(request, "/api/v1/webhooks/revenuecat", {
    method: "POST",
    body: rawBody,
    extraHeaders,
    unavailableMessage: "The billing webhook service is unavailable.",
  });
}
