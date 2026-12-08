import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function POST(
  request: Request,
  context: { params: Promise<{ itemId: string }> },
) {
  const { itemId } = await context.params;
  const platform = new URL(request.url).searchParams.get("platform");
  const suffix = platform ? `?platform=${encodeURIComponent(platform)}` : "";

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
