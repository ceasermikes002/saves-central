import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/youtube/sync", {
    method: "POST",
    unavailableMessage: "The YouTube sync service is unavailable.",
  });
}
