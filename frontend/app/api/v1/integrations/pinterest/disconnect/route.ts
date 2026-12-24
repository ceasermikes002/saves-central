import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function DELETE(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/pinterest/disconnect", {
    method: "DELETE",
    unavailableMessage: "The Pinterest integration service is unavailable.",
  });
}
