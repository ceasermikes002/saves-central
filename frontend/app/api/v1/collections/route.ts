import { proxyToBackend } from "../../../lib/server/backend-proxy";

function platformSuffix(request: Request): string {
  const platform = new URL(request.url).searchParams.get("platform");
  return platform ? `?platform=${encodeURIComponent(platform)}` : "";
}

export async function GET(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/collections${platformSuffix(request)}`,
    {
      method: "GET",
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}

export async function POST(request: Request) {
  return proxyToBackend(
    request,
    `/api/v1/collections${platformSuffix(request)}`,
    {
      method: "POST",
      body: await request.text(),
      unavailableMessage: "The collections backend is unavailable.",
    },
  );
}
