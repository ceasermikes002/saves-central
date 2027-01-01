import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../../lib/server/backend-proxy";

const QUERY_KEYS = ["account_id"] as const;

export async function POST(request: Request) {
  const suffix = buildForwardedQuery(request, QUERY_KEYS);
  return proxyToBackend(
    request,
    `/api/v1/integrations/youtube/playlists${suffix}`,
    {
      method: "POST",
      body: await request.text(),
      unavailableMessage: "The YouTube playlist sync service is unavailable.",
    },
  );
}
