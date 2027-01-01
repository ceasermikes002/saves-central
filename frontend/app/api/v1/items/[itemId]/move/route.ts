import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["platform", "account_id"] as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ itemId: string }> },
) {
  const { itemId } = await context.params;
  const suffix = buildForwardedQuery(request, QUERY_KEYS);

  return proxyToBackend(
    request,
    `/api/v1/items/${encodeURIComponent(itemId)}/move${suffix}`,
    {
      method: "POST",
      body: await request.text(),
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
