import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const query = new URL(request.url).searchParams;
  const forwarded = new URLSearchParams({
    page: query.get("page") ?? "1",
    per_page: query.get("per_page") ?? "20",
  });
  for (const key of ["platform", "cursor", "source", "q"] as const) {
    const value = query.get(key);
    if (value) {
      forwarded.set(key, value);
    }
  }

  return proxyToBackend(
    request,
    `/api/v1/collections/${encodeURIComponent(id)}/items?${forwarded.toString()}`,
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
  const platform = new URL(request.url).searchParams.get("platform");
  const suffix = platform ? `?platform=${encodeURIComponent(platform)}` : "";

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
