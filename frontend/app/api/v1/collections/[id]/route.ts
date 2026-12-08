import { proxyToBackend } from "../../../../lib/server/backend-proxy";

function platformSuffix(request: Request): string {
  const platform = new URL(request.url).searchParams.get("platform");
  return platform ? `?platform=${encodeURIComponent(platform)}` : "";
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}${platformSuffix(request)}`,
    {
      method: "PATCH",
      body: await request.text(),
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}${platformSuffix(request)}`,
    {
      method: "DELETE",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
