import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["platform", "account_id"] as const;

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}${buildForwardedQuery(request, QUERY_KEYS)}`,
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
    `/api/v1/collections/${encodeURIComponent(id)}${buildForwardedQuery(request, QUERY_KEYS)}`,
    {
      method: "DELETE",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
