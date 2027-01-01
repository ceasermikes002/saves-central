import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["account_id"] as const;

export async function POST(request: Request) {
  const suffix = buildForwardedQuery(request, QUERY_KEYS);
  const body = await request.text();
  return proxyToBackend(request, `/api/v1/integrations/youtube/sync${suffix}`, {
    method: "POST",
    body: body.length > 0 ? body : undefined,
    unavailableMessage: "The YouTube sync service is unavailable.",
  });
}
