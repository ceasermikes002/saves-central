import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/x/status", {
    method: "GET",
    unavailableMessage: "The X integration service is unavailable.",
  });
}
