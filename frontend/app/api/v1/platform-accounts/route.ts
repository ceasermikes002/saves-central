import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../lib/server/backend-proxy";

const LIST_QUERY_KEYS = ["platform"] as const;

export async function GET(request: Request) {
  const suffix = buildForwardedQuery(request, LIST_QUERY_KEYS);
  return proxyToBackend(request, `/api/v1/platform-accounts${suffix}`, {
    method: "GET",
    unavailableMessage: "The platform accounts backend is unavailable.",
  });
}

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/platform-accounts", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The platform accounts backend is unavailable.",
  });
}
