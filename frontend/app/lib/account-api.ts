import { buildLoginRedirectPath } from "./auth-redirect";
import type { AuthUser } from "./auth-api";
import {
  ApiRequestError,
  clearApiResponseCache,
  isRecord,
} from "./saved-library-api";

export interface AccountProfile extends AuthUser {
  createdAt: string | null;
}

export interface AccountLibraryStats {
  instagramItems: number;
  instagramCollections: number;
  xItems: number;
  xCollections: number;
  youtubeItems: number;
  youtubeCollections: number;
  pinterestItems: number;
  pinterestCollections: number;
  tiktokItems: number;
  tiktokCollections: number;
  xConnected: boolean;
  xUsername: string | null;
}

export interface AccountOverview {
  user: AccountProfile;
  hasPassword: boolean;
  stats: AccountLibraryStats;
}

function parseAccountProfile(value: unknown): AccountProfile {
  if (
    !isRecord(value) ||
    typeof value.id !== "number" ||
    typeof value.email !== "string"
  ) {
    throw new Error("The account profile response was invalid.");
  }

  return {
    id: value.id,
    email: value.email,
    name: typeof value.name === "string" ? value.name : null,
    image: typeof value.image === "string" ? value.image : null,
    emailVerifiedAt:
      typeof value.email_verified_at === "string"
        ? value.email_verified_at
        : null,
    createdAt:
      typeof value.created_at === "string" ? value.created_at : null,
  };
}

function parseStats(value: unknown): AccountLibraryStats {
  if (!isRecord(value)) {
    throw new Error("The account stats response was invalid.");
  }
  return {
    instagramItems:
      typeof value.instagram_items === "number" ? value.instagram_items : 0,
    instagramCollections:
      typeof value.instagram_collections === "number"
        ? value.instagram_collections
        : 0,
    xItems: typeof value.x_items === "number" ? value.x_items : 0,
    xCollections:
      typeof value.x_collections === "number" ? value.x_collections : 0,
    youtubeItems:
      typeof value.youtube_items === "number" ? value.youtube_items : 0,
    youtubeCollections:
      typeof value.youtube_collections === "number"
        ? value.youtube_collections
        : 0,
    pinterestItems:
      typeof value.pinterest_items === "number" ? value.pinterest_items : 0,
    pinterestCollections:
      typeof value.pinterest_collections === "number"
        ? value.pinterest_collections
        : 0,
    tiktokItems:
      typeof value.tiktok_items === "number" ? value.tiktok_items : 0,
    tiktokCollections:
      typeof value.tiktok_collections === "number"
        ? value.tiktok_collections
        : 0,
    xConnected: value.x_connected === true,
    xUsername:
      typeof value.x_username === "string" && value.x_username.trim()
        ? value.x_username
        : null,
  };
}

async function readAccountError(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (isRecord(data) && typeof data.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // Ignore non-JSON bodies and use fallback.
  }
  if (response.status === 404) {
    return "Account endpoint not found (404). Restart the backend server so it picks up the latest routes.";
  }
  return `${fallback} (${response.status}).`;
}

function redirectOnUnauthorized(): never {
  clearApiResponseCache();
  if (typeof window !== "undefined") {
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
  }
  throw new ApiRequestError("Your session has expired.", 401);
}

/** Fetches the signed-in user's account profile, password flag, and library counts. */
export async function getAccountOverview(
  signal?: AbortSignal,
): Promise<AccountOverview> {
  const response = await fetch("/api/v1/account", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    const message = await readAccountError(
      response,
      "Could not load account settings",
    );
    throw new ApiRequestError(message, response.status);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The account response was invalid.");
  }
  return {
    user: parseAccountProfile(data.user),
    hasPassword: data.has_password === true,
    stats: parseStats(data.stats),
  };
}

/** Updates the signed-in user's display name and/or avatar preference and returns the saved profile. */
export async function updateAccountProfile(input: {
  name?: string | null;
  image?: string | null;
}): Promise<AccountProfile> {
  const payload: { name?: string | null; image?: string | null } = {};
  if ("name" in input) {
    payload.name = input.name;
  }
  if ("image" in input) {
    payload.image = input.image;
  }

  const response = await fetch("/api/v1/account/profile", {
    method: "PATCH",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (response.status === 401) {
    redirectOnUnauthorized();
  }
  if (!response.ok) {
    const message = await readAccountError(
      response,
      "Could not update profile",
    );
    throw new ApiRequestError(message, response.status);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The profile update response was invalid.");
  }
  return parseAccountProfile(data.user);
}

/**
 * Permanently deletes the signed-in user's account and clears local client cache.
 * Note: HTTP 401 here indicates an incorrect password confirmation, not an expired session,
 * so the error is returned directly to the form rather than redirecting to `/login`.
 */
export async function deleteAccount(input: {
  password?: string;
  confirmation: string;
}): Promise<void> {
  const response = await fetch("/api/v1/account", {
    method: "DELETE",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      password: input.password ?? "",
      confirmation: input.confirmation,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const message = await readAccountError(
      response,
      "Could not delete account",
    );
    throw new ApiRequestError(message, response.status);
  }

  clearApiResponseCache();
}
