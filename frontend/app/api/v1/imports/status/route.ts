import { proxyToBackend } from "../../../../lib/server/backend-proxy";

function platformSuffix(request: Request): string {
  const platform = new URL(request.url).searchParams.get("platform");
  return platform ? `?platform=${encodeURIComponent(platform)}` : "";
}

/**
 * Proxies latest manual-import freshness metadata for the signed-in user.
 */
export async function GET(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/imports/status${platformSuffix(request)}`,
    {
      method: "GET",
      unavailableMessage: "The import status service is unavailable.",
    },
  );
}
