import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/auth/session", {
    method: "GET",
    unavailableMessage: "The authentication backend is unavailable.",
  });
}
