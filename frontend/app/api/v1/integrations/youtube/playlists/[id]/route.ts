import { proxyToBackend } from "../../../../../../lib/server/backend-proxy";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/integrations/youtube/playlists/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      unavailableMessage: "The YouTube playlist sync service is unavailable.",
    },
  );
}
