import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../lib/server/backend-proxy";

const ALLOWED_QUERY_KEYS = [
  "platform",
  "account_slot",
  "account_id",
  "collection_id",
  "q",
  "page",
  "per_page",
  "cursor",
] as const;

export async function GET(request: Request) {
  const suffix = buildForwardedQuery(request, ALLOWED_QUERY_KEYS);

  return proxyToBackend(request, `/api/v1/items${suffix}`, {
    method: "GET",
    unavailableMessage: "The library search backend is unavailable.",
  });
}

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/items", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The library backend is unavailable.",
  });
}
