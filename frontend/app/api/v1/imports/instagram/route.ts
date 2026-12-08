import { connection } from "next/server";

const backendUrl = process.env.BACKEND_URL ?? "http://localhost:8080";
const MAX_IMPORT_BODY_BYTES = 50 * 1024 * 1024;

type StreamingRequestInit = RequestInit & { duplex: "half" };

/**
 * Streams a multipart Instagram export upload (`saved_posts` + `saved_collections`)
 * directly to the Rust backend without buffering or re-encoding the form body in Node.
 */
export async function POST(request: Request) {
  await connection();

  const contentType = request.headers.get("content-type");
  if (!contentType || !contentType.toLowerCase().startsWith("multipart/form-data")) {
    return Response.json(
      { error: "Expected a multipart/form-data upload." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BODY_BYTES) {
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

  const forwardHeaders: Record<string, string> = {
    "content-type": contentType,
  };
  if (contentLengthHeader) {
    forwardHeaders["content-length"] = contentLengthHeader;
  }

  try {
    const init: StreamingRequestInit = {
      method: "POST",
      headers: forwardHeaders,
      body: request.body,
      duplex: "half",
      cache: "no-store",
    };

    const response = await fetch(`${backendUrl}/api/v1/imports/instagram`, init);
    const body = await response.text();

    return new Response(body, {
      status: response.status,
      headers: {
        "content-type":
          response.headers.get("content-type") ?? "application/json",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to reach the Instagram import backend", error);
    return Response.json(
      { error: "The import backend is unavailable." },
      { status: 502, headers: { "cache-control": "private, no-store" } },
    );
  }
}
