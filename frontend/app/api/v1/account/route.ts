import { proxyToBackend } from "../../../lib/server/backend-proxy";

export async function GET(request: Request) {
  return proxyToBackend(request, "/api/v1/account", {
    method: "GET",
    unavailableMessage: "The account service is unavailable.",
  });
}

export async function DELETE(request: Request) {
  return proxyToBackend(request, "/api/v1/account", {
    method: "DELETE",
    body: await request.text(),
    unavailableMessage: "The account service is unavailable.",
  });
}
