import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const query = new URL(request.url).searchParams;
  const page = query.get("page") ?? "1";
  const perPage = query.get("per_page") ?? "20";

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items?page=${encodeURIComponent(page)}&per_page=${encodeURIComponent(perPage)}`,
    {
      method: "GET",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
