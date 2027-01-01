import {
  buildForwardedQuery,
  proxyToBackend,
} from "../../../../lib/server/backend-proxy";

const MAX_IMPORT_BODY_BYTES = 50 * 1024 * 1024;
const QUERY_KEYS = ["account_id"] as const;

/**
 * Streams a multipart Pinterest Subject Access Request HTML upload (`0001.html`, `0002.html`, …)
 * directly to the Rust backend without buffering or re-encoding the form body in Node.
 */
export async function POST(request: Request) {
  const contentType = request.headers.get("content-type");
  if (
    !contentType ||
    !contentType.toLowerCase().startsWith("multipart/form-data")
  ) {
    return Response.json(
      { error: "Expected a multipart/form-data upload." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_IMPORT_BODY_BYTES
    ) {
      return Response.json(
        { error: "Combined upload exceeds the 50 MB limit." },
        { status: 413, headers: { "cache-control": "private, no-store" } },
      );
    }
  }

  if (!request.body) {
    return Response.json(
      { error: "The upload request body was empty." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  const extraHeaders: Record<string, string> = {
    "content-type": contentType,
  };
  if (contentLengthHeader) {
    extraHeaders["content-length"] = contentLengthHeader;
  }

  const suffix = buildForwardedQuery(request, QUERY_KEYS);
  return proxyToBackend(request, `/api/v1/imports/pinterest${suffix}`, {
    method: "POST",
    body: request.body,
    duplex: "half",
    extraHeaders,
    unavailableMessage: "The import backend is unavailable.",
  });
}
