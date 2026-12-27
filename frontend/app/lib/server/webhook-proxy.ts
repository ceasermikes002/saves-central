import { proxyToBackend } from "./backend-proxy";

/** Maximum webhook request body size accepted before forwarding to the backend (512 KB). */
export const MAX_WEBHOOK_PAYLOAD_BYTES = 512 * 1024;

interface WebhookProxyOptions {
  /** Provider-specific authentication / signature headers to preserve verbatim. */
  allowedHeaders: readonly string[];
  /** Error message returned with HTTP 502 when the backend cannot be reached. */
  unavailableMessage: string;
}

type BoundedBodyResult =
  | { ok: true; body: Uint8Array<ArrayBuffer> }
  | { ok: false; response: Response };

function webhookErrorResponse(message: string, status: number): Response {
  return Response.json(
    { error: message },
    { status, headers: { "cache-control": "private, no-store" } },
  );
}

/**
 * Reads the incoming webhook body as exact raw bytes while enforcing an upper size cap
 * during streaming so oversized payloads are rejected with `413` before buffering unbounded
 * memory, and empty bodies are rejected with `400`.
 */
async function readBoundedWebhookBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedBodyResult> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: webhookErrorResponse(
          "Webhook payload exceeds the 512 KB limit.",
          413,
        ),
      };
    }
  }

  if (!request.body) {
    return {
      ok: false,
      response: webhookErrorResponse("Webhook payload cannot be empty.", 400),
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          response: webhookErrorResponse(
            "Webhook payload exceeds the 512 KB limit.",
            413,
          ),
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      response: webhookErrorResponse("Webhook payload cannot be empty.", 400),
    };
  }

  const buffer = new ArrayBuffer(totalBytes);
  const rawBytes = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    rawBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, body: rawBytes };
}

/**
 * Validates size bounds and forwards a raw-byte webhook payload plus allowlisted signature
 * headers to the Rust backend. Preserves exact bytes for HMAC verification and returns `502`
 * on upstream failure so providers retry automatically.
 */
export async function proxyWebhookToBackend(
  request: Request,
  backendPath: string,
  options: WebhookProxyOptions,
): Promise<Response> {
  const bodyResult = await readBoundedWebhookBody(
    request,
    MAX_WEBHOOK_PAYLOAD_BYTES,
  );
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const extraHeaders: Record<string, string> = {};
  for (const headerName of options.allowedHeaders) {
    const value = request.headers.get(headerName);
    if (value) {
      extraHeaders[headerName] = value;
    }
  }

  return proxyToBackend(request, backendPath, {
    method: "POST",
    body: bodyResult.body,
    extraHeaders,
    unavailableMessage: options.unavailableMessage,
  });
}
