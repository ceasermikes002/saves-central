import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/platform-accounts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: await request.text(),
      unavailableMessage: "The platform accounts backend is unavailable.",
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
    `/api/v1/platform-accounts/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      unavailableMessage: "The platform accounts backend is unavailable.",
    },
  );
}
