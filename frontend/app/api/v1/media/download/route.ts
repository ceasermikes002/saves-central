import { connection } from "next/server";
import { getServerSession } from "../../../../lib/server/session";

const ALLOWED_MEDIA_HOSTS = new Set(["i.pinimg.com", "pbs.twimg.com"]);
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

function parseAllowedMediaUrl(raw: string | null): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    if (!ALLOWED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeFilename(raw: string | null, contentType: string): string {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const defaultExt = MIME_TO_EXTENSION[mime] ?? "jpg";
  const cleaned = (raw ?? "")
    .trim()
    .replace(/[/\\]+/g, "-")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);

  if (!cleaned) {
    return `save.${defaultExt}`;
  }

  const hasKnownExt = /\.(jpe?g|png|webp|gif|avif)$/i.test(cleaned);
  return hasKnownExt ? cleaned : `${cleaned}.${defaultExt}`;
}

async function fetchAllowlistedImage(target: URL): Promise<Response | null> {
  try {
    const response = await fetch(target.toString(), {
      method: "GET",
      // Reject redirects so upstream responses cannot escape ALLOWED_MEDIA_HOSTS.
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: {
        accept: "image/*",
      },
    });
    if (!response.ok) {
      return null;
    }
    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) {
      return null;
    }
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const length = Number(contentLengthHeader);
      if (Number.isFinite(length) && length > MAX_DOWNLOAD_BYTES) {
        return null;
      }
    }
    return response;
  } catch {
    return null;
  }
}

/**
 * Authenticated, strictly allow-listed image download proxy for direct-CDN saves
 * (Pinterest `i.pinimg.com` and X `pbs.twimg.com`). Forces `Content-Disposition: attachment`
 * so cross-origin images download cleanly instead of navigating away in the browser.
 */
export async function GET(request: Request) {
  await connection();

  const session = await getServerSession();
  if (session.status !== "authenticated") {
    return Response.json(
      { error: "Sign in to download saved media." },
      { status: 401, headers: { "cache-control": "private, no-store" } },
    );
  }

  const { searchParams } = new URL(request.url);
  const primaryUrl = parseAllowedMediaUrl(searchParams.get("url"));
  const fallbackUrl = parseAllowedMediaUrl(searchParams.get("fallback"));

  if (!primaryUrl) {
    return Response.json(
      { error: "This media URL cannot be downloaded directly." },
      { status: 400, headers: { "cache-control": "private, no-store" } },
    );
  }

  let upstream = await fetchAllowlistedImage(primaryUrl);
  if (!upstream && fallbackUrl) {
    upstream = await fetchAllowlistedImage(fallbackUrl);
  }

  if (!upstream || !upstream.body) {
    return Response.json(
      { error: "Could not download this image from the source CDN." },
      { status: 502, headers: { "cache-control": "private, no-store" } },
    );
  }

  const contentType =
    upstream.headers.get("content-type") ?? "application/octet-stream";
  const filename = sanitizeFilename(searchParams.get("filename"), contentType);

  const headers = new Headers({
    "content-type": contentType,
    "content-disposition": `attachment; filename="${filename}"`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) {
    headers.set("content-length", contentLength);
  }

  return new Response(upstream.body, {
    status: 200,
    headers,
  });
}
