import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/billing/status", {
    method: "GET",
    unavailableMessage: "The billing service is unavailable.",
  });
}
