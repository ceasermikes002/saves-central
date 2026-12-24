import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/pinterest/sync", {
    method: "POST",
    unavailableMessage: "The Pinterest sync service is unavailable.",
  });
}
