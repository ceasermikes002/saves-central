import { proxyWebhookToBackend } from "../../../../lib/server/webhook-proxy";

const REVENUECAT_WEBHOOK_HEADERS = [
  "authorization",
  "x-revenuecat-webhook-signature",
] as const;

/**
 * Raw-body passthrough proxy for RevenueCat webhooks (`POST /api/v1/webhooks/revenuecat`).
 *
 * Enforces the 512 KB payload limit, rejects empty payloads, and preserves exact raw payload
 * bytes and RevenueCat authentication/HMAC headers for verification by the Rust backend.
 */
export async function POST(request: Request) {
  return proxyWebhookToBackend(request, "/api/v1/webhooks/revenuecat", {
    allowedHeaders: REVENUECAT_WEBHOOK_HEADERS,
    unavailableMessage: "The billing webhook service is unavailable.",
  });
}
