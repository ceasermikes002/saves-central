import { proxyToBackend } from "../../../../../../lib/server/backend-proxy";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
) {
  const { id, itemId } = await context.params;
  const platform = new URL(request.url).searchParams.get("platform");
  const suffix = platform ? `?platform=${encodeURIComponent(platform)}` : "";

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}${suffix}`,
    {
      method: "DELETE",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
