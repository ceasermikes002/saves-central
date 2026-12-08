import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/x/sync", {
    method: "POST",
    unavailableMessage: "The X sync service is unavailable.",
  });
}
