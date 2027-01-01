import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["platform", "account_id"] as const;

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
) {
  const { id, itemId } = await context.params;
  const suffix = buildForwardedQuery(request, QUERY_KEYS);

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}${suffix}`,
    {
      method: "DELETE",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
