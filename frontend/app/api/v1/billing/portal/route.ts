import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/billing/portal", {
    method: "POST",
    body: await request.text(),
    unavailableMessage: "The billing portal service is unavailable.",
  });
}
