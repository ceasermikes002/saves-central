import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["account_id"] as const;

export async function GET(request: Request) {
  const suffix = buildForwardedQuery(request, QUERY_KEYS);
  return proxyToBackend(request, `/api/v1/integrations/x/status${suffix}`, {
    method: "GET",
    unavailableMessage: "The X integration service is unavailable.",
  });
}
