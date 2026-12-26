import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/billing/checkout", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The billing checkout service is unavailable.",
  });
}
