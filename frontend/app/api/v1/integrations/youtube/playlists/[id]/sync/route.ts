import { proxyToBackend } from "../../../../../../../lib/server/backend-proxy";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/integrations/youtube/playlists/${encodeURIComponent(id)}/sync`,
    {
      method: "POST",
      unavailableMessage: "The YouTube sync service is unavailable.",
    },
  );
}
