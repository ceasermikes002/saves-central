import { proxyWebhookToBackend } from "../../../../lib/server/webhook-proxy";

const POLAR_WEBHOOK_HEADERS = [
  "webhook-id",
  "webhook-timestamp",
  "webhook-signature",
] as const;

/**
 * Raw-body passthrough proxy for Polar Standard Webhooks (`POST /api/v1/webhooks/polar`).
 *
 * Enforces the 512 KB payload limit, rejects empty payloads, and forwards exact raw bytes
 * plus Standard Webhooks signature headers so HMAC-SHA256 verification on the Rust backend
 * sees the untouched payload delivered by Polar.
 */
export async function POST(request: Request) {
  return proxyWebhookToBackend(request, "/api/v1/webhooks/polar", {
    allowedHeaders: POLAR_WEBHOOK_HEADERS,
    unavailableMessage: "The billing webhook service is unavailable.",
  });
}
