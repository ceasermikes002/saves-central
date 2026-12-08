import { proxyToBackend } from "../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/collections", {
    method: "GET",
    unavailableMessage: "The collections backend is unavailable.",
  });
}
