import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  return proxyToBackend(request, "/api/v1/auth/logout", {
    method: "POST",
    unavailableMessage: "The authentication backend is unavailable.",
  });
}
