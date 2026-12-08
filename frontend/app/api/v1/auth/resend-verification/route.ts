import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  const body = await request.text();
  return proxyToBackend(request, "/api/v1/auth/resend-verification", {
    method: "POST",
    body,
    extraHeaders: { "content-type": "application/json" },
    unavailableMessage: "The authentication backend is unavailable.",
  });
}
