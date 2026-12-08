import { proxyToBackend } from "../../../../lib/server/backend-proxy";

export async function PATCH(request: Request) {
  return proxyToBackend(request, "/api/v1/account/profile", {
    method: "PATCH",
    body: await request.text(),
    unavailableMessage: "The account service is unavailable.",
  });
}
