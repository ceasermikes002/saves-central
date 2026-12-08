import {
  ApiRequestError,
  clearApiResponseCache,
  isRecord,
} from "./saved-library-api";

export interface AuthUser {
  id: number;
  email: string;
  name: string | null;
  image: string | null;
}

function parseUser(value: unknown): AuthUser {
  if (
    !isRecord(value) ||
    typeof value.id !== "number" ||
    typeof value.email !== "string"
  ) {
    throw new Error("The authentication response was invalid.");
  }

  return {
    id: value.id,
    email: value.email,
    name: typeof value.name === "string" ? value.name : null,
    image: typeof value.image === "string" ? value.image : null,
  };
}

function formatAuthErrorMessage(raw: string | null, status: number): string {
  switch (raw?.trim().toLowerCase()) {
    case "invalid credentials":
      return "Incorrect email or password.";
    case "email already in use":
      return "An account with this email already exists.";
    case "password too weak":
      return "Password must be at least 8 characters long.";
    case "session not found or expired":
      return "Your session has expired. Please sign in again.";
    case "email not verified":
      return "Please verify your email address before signing in.";
    default:
      if (raw && raw.trim()) return raw.trim();
      if (status === 502 || status === 503) {
        return "Could not reach the backend server. Make sure it is running and try again.";
      }
      return `Authentication request failed (${status}).`;
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (isRecord(data) && typeof data.error === "string") {
      return formatAuthErrorMessage(data.error, response.status);
    }
  } catch {
    // Fall through to status-based fallback when body is not JSON.
  }
  return formatAuthErrorMessage(null, response.status);
}

/**
 * Returns the currently signed-in user, or `null` when no active session exists.
 * Throws on network/server errors so callers can distinguish offline backends from signed-out state.
 */
export async function getCurrentUser(
  signal?: AbortSignal,
): Promise<AuthUser | null> {
  const response = await fetch("/api/v1/auth/session", {
    cache: "no-store",
    signal,
  });

  if (response.status === 401) {
    return null;
  }

  if (!response.ok) {
    throw new ApiRequestError(
      await readErrorMessage(response),
      response.status,
    );
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The session response was invalid.");
  }
  return parseUser(data.user);
}

/** Signs in an existing user with email and password and sets the session cookie. */
export async function loginWithPassword(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const response = await fetch("/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: input.email.trim(),
      password: input.password,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new ApiRequestError(
      await readErrorMessage(response),
      response.status,
    );
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The login response was invalid.");
  }

  clearApiResponseCache();
  return parseUser(data.user);
}

/** Registers a new user and immediately signs them in via `rs-auth` auto sign-in. */
export async function signupWithPassword(input: {
  email: string;
  password: string;
  name?: string;
}): Promise<AuthUser> {
  const trimmedName = input.name?.trim();
  const response = await fetch("/api/v1/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: input.email.trim(),
      password: input.password,
      name: trimmedName ? trimmedName : null,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new ApiRequestError(
      await readErrorMessage(response),
      response.status,
    );
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The signup response was invalid.");
  }

  clearApiResponseCache();
  return parseUser(data.user);
}

/** Revokes the current session on the Rust backend and clears the local API cache. */
export async function logoutSession(): Promise<void> {
  const response = await fetch("/api/v1/auth/logout", {
    method: "POST",
    cache: "no-store",
  });

  clearApiResponseCache();

  // Treat 401 as already logged out so the client can cleanly transition to /login.
  if (!response.ok && response.status !== 401) {
    throw new ApiRequestError(
      await readErrorMessage(response),
      response.status,
    );
  }
}

export { resolveSafeNextPath } from "./auth-redirect";
