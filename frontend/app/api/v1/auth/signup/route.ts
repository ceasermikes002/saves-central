import { annotateAuthResponse } from "../../../../lib/server/auth-proxy";
import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function POST(request: Request) {
  const body = await request.text();
  const response = await proxyToBackend(request, "/api/v1/auth/signup", {
    method: "POST",
    body,
    extraHeaders: { "content-type": "application/json" },
    unavailableMessage: "The authentication backend is unavailable.",
  });

  return annotateAuthResponse(response, (hasSession) => ({
    requires_verification: !hasSession,
  }));
}
