import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/pinterest/status", {
    method: "GET",
    unavailableMessage: "The Pinterest integration service is unavailable.",
  });
}
