import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/youtube/status", {
    method: "GET",
    unavailableMessage: "The YouTube integration service is unavailable.",
  });
}
