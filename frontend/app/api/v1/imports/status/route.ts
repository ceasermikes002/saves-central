import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["platform", "account_id"] as const;

/**
 * Proxies latest manual-import freshness metadata for the signed-in user.
 */
export async function GET(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/imports/status${buildForwardedQuery(request, QUERY_KEYS)}`,
    {
      method: "GET",
      unavailableMessage: "The import status service is unavailable.",
    },
  );
}
