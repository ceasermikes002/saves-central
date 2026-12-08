import { proxyToBackend } from "../../../../../lib/server/backend-proxy";

export async function DELETE(request: Request) {
  return proxyToBackend(request, "/api/v1/integrations/x/disconnect", {
    method: "DELETE",
    unavailableMessage: "The X integration service is unavailable.",
  });
}
