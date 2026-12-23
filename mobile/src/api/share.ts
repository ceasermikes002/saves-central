import {
  isRecord,
  parseLibraryItem,
  type LibraryItem,
  type LibraryPlatform,
} from "@saves-central/core";
import { apiRequest } from "./client";

export interface QuickSaveUrlInput {
  url: string;
  collectionId?: string | null;
  caption?: string | null;
  title?: string | null;
}

export interface QuickSaveUrlResult {
  item: LibraryItem;
  created: boolean;
}

export interface IncomingSharePayload {
  url: string;
  title: string;
  rawText: string;
}

/**
 * Extracts a normalized URL and optional title from an OS `ShareIntent` payload
 * (iOS Share Extension or Android `ACTION_SEND`).
 */
export function extractSharePayload(shareIntent: {
  webUrl?: string | null;
  text?: string | null;
  meta?: { title?: string } | null;
}): IncomingSharePayload {
  const rawText = shareIntent.text?.trim() ?? "";
  const directWebUrl = shareIntent.webUrl?.trim() ?? "";
  const url =
    normalizeShareUrl(directWebUrl) ??
    extractFirstUrl(rawText) ??
    directWebUrl;

  const rawTitle = shareIntent.meta?.title?.trim() ?? "";
  // Ignore titles that are just a duplicate of the shared URL itself.
  const title =
    rawTitle && rawTitle !== url && !/^https?:\/\//i.test(rawTitle)
      ? rawTitle
      : "";

  return { url, title, rawText };
}

const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/i;

/**
 * Extracts the first `http(s)` URL embedded inside shared text (common when
 * Android `ACTION_SEND` or iOS Share Sheet includes a post title alongside the URL).
 */
export function extractFirstUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(URL_REGEX);
  if (!match) return null;
  // Strip trailing sentence punctuation that frequently follows pasted links.
  return match[0].replace(/[),.;!?]+$/, "");
}

/**
 * Normalizes a user-pasted or shared URL string into a valid `http(s)` URL.
 * Prepends `https://` when a bare domain like `x.com/...` is pasted.
 */
export function normalizeShareUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate =
    /^https?:\/\//i.test(trimmed) || trimmed.includes("://")
      ? trimmed
      : trimmed.includes(".") && !trimmed.includes(" ")
        ? `https://${trimmed}`
        : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function isPinterestHost(hostname: string): boolean {
  if (hostname === "pin.it" || hostname === "www.pin.it" || hostname === "pinterest.com") {
    return true;
  }
  const labels = hostname.split(".");
  const pinIndex = labels.indexOf("pinterest");
  if (pinIndex === -1) return false;
  const trailing = labels.slice(pinIndex + 1);
  if (trailing.length < 1 || trailing.length > 2) return false;
  if (!trailing.every((part) => /^[a-z]{2,4}$/.test(part))) return false;
  if (pinIndex === 0) return true;
  if (pinIndex === 1) {
    const sub = labels[0] ?? "";
    return sub === "www" || sub === "m" || /^[a-z]{2}$/.test(sub);
  }
  return false;
}

/**
 * Detects which supported Saves Central platform owns `rawUrl`, mirroring the
 * backend host matcher in `backend/src/repositories/saved_items.rs`.
 */
export function detectPlatformFromUrl(rawUrl: string): LibraryPlatform | null {
  const normalized = normalizeShareUrl(rawUrl);
  if (!normalized) return null;

  let hostname: string;
  try {
    hostname = new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (
    hostname === "instagram.com" ||
    hostname === "www.instagram.com" ||
    hostname === "m.instagram.com" ||
    hostname === "instagr.am" ||
    hostname === "www.instagr.am"
  ) {
    return "instagram";
  }

  if (
    hostname === "x.com" ||
    hostname === "www.x.com" ||
    hostname === "mobile.x.com" ||
    hostname === "twitter.com" ||
    hostname === "www.twitter.com" ||
    hostname === "mobile.twitter.com" ||
    hostname === "fxtwitter.com" ||
    hostname === "www.fxtwitter.com" ||
    hostname === "vxtwitter.com" ||
    hostname === "www.vxtwitter.com"
  ) {
    return "x";
  }

  if (
    hostname === "youtube.com" ||
    hostname === "www.youtube.com" ||
    hostname === "m.youtube.com" ||
    hostname === "music.youtube.com" ||
    hostname === "youtu.be" ||
    hostname === "www.youtu.be"
  ) {
    return "youtube";
  }

  if (isPinterestHost(hostname)) {
    return "pinterest";
  }

  if (
    hostname === "tiktok.com" ||
    hostname === "www.tiktok.com" ||
    hostname === "m.tiktok.com" ||
    hostname === "vm.tiktok.com" ||
    hostname === "vt.tiktok.com" ||
    hostname === "tiktokv.com" ||
    hostname === "www.tiktokv.com"
  ) {
    return "tiktok";
  }

  return null;
}

/**
 * Saves a URL directly to the signed-in user's library via `POST /api/v1/items`.
 */
export async function quickSaveUrl(
  input: QuickSaveUrlInput,
): Promise<QuickSaveUrlResult> {
  const normalizedUrl = normalizeShareUrl(input.url);
  if (!normalizedUrl) {
    throw new Error("Enter a valid http:// or https:// URL to save.");
  }

  const raw = await apiRequest("/api/v1/items", {
    method: "POST",
    body: {
      url: normalizedUrl,
      collection_id: input.collectionId ?? null,
      caption: input.caption?.trim() ? input.caption.trim() : null,
      title: input.title?.trim() ? input.title.trim() : null,
    },
  });

  if (!isRecord(raw) || !raw.item) {
    throw new Error("The quick-save response was invalid.");
  }

  return {
    item: parseLibraryItem(raw.item),
    created: raw.created !== false,
  };
}
