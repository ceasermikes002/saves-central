import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/youtube/playlists", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The YouTube playlist sync service is unavailable.",
  });
}
