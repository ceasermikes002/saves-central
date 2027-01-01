import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../lib/server/backend-proxy";

const QUERY_KEYS = ["platform", "account_id"] as const;

export async function GET(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/collections${buildForwardedQuery(request, QUERY_KEYS)}`,
    {
      method: "GET",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}

export async function POST(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/collections${buildForwardedQuery(request, QUERY_KEYS)}`,
    {
      method: "POST",
      body: await request.text(),
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
