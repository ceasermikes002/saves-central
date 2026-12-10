import { proxyToBackend } from "../../../lib/server/backend-proxy";

const ALLOWED_QUERY_KEYS = [
  "platform",
  "collection_id",
  "q",
  "page",
  "per_page",
  "cursor",
] as const;

export async function GET(request: Request) {
  const incoming = new URL(request.url).searchParams;
  const forwarded = new URLSearchParams();
  for (const key of ALLOWED_QUERY_KEYS) {
    const value = incoming.get(key);
    if (value !== null && value !== "") {
      forwarded.set(key, value);
    }
  }
  const suffix = forwarded.toString() ? `?${forwarded.toString()}` : "";

  return proxyToBackend(request, `/api/v1/items${suffix}`, {
    method: "GET",
    unavailableMessage: "The library search backend is unavailable.",
  });
}
