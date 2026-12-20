import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/items/ai-search", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The AI search backend is unavailable.",
  });
}
