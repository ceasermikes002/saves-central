import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["account_id"] as const;

export async function POST(request: Request) {
  const suffix = buildForwardedQuery(request, QUERY_KEYS);
  const body = await request.text();
  return proxyToBackend(request, `/api/v1/integrations/x/connect${suffix}`, {
    method: "POST",
    body: body.length > 0 ? body : undefined,
    unavailableMessage: "The X integration service is unavailable.",
  });
}
