import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const GET_QUERY_KEYS = [
  "page",
  "per_page",
  "platform",
  "account_id",
  "cursor",
  "source",
  "q",
] as const;

const POST_QUERY_KEYS = ["platform", "account_id"] as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const suffix = buildForwardedQuery(request, GET_QUERY_KEYS, {
    page: "1",
    per_page: "20",
  });

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items${suffix}`,
    {
      method: "GET",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const suffix = buildForwardedQuery(request, POST_QUERY_KEYS);

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items${suffix}`,
    {
      method: "POST",
      body: await request.text(),
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
