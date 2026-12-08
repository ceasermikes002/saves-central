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
  emailVerifiedAt: string | null;
}

export interface SignupResult {
  user: AuthUser;
  requiresVerification: boolean;
}

export interface VerifyEmailResult {
  user: AuthUser;
  signedIn: boolean;
}

export interface AuthEmailActionResult {
  message: string;
}

export type ResendVerificationResult = AuthEmailActionResult;

/** Structured auth error carrying the normalized backend error code and optional retry cooldown. */
export class AuthApiError extends ApiRequestError {
  readonly code: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message, status);
    this.name = "AuthApiError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isEmailNotVerifiedError(error: unknown): boolean {
  return error instanceof AuthApiError && error.code === "email not verified";
}

export function isInvalidTokenError(error: unknown): boolean {
  return error instanceof AuthApiError && error.code === "token invalid or expired";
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
    emailVerifiedAt:
      typeof value.email_verified_at === "string"
        ? value.email_verified_at
        : null,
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
      return "Your session has expired. Sign in again.";
    case "email not verified":
      return "Verify your email address before signing in.";
    case "token invalid or expired":
      return "This link is invalid or has expired. Request a new link below.";
    default:
      if (raw && raw.trim()) return raw.trim();
      if (status === 502 || status === 503) {
        return "Could not reach the backend server. Make sure it is running and try again.";
      }
      return `Authentication request failed (${status}).`;
  }
}

async function readAuthError(response: Response): Promise<AuthApiError> {
  let rawCode: string | null = null;
  let retryAfterSeconds: number | null = null;

  const retryHeader = response.headers.get("retry-after");
  if (retryHeader) {
    const parsedHeader = Number.parseInt(retryHeader, 10);
    if (Number.isFinite(parsedHeader) && parsedHeader > 0) {
      retryAfterSeconds = parsedHeader;
    }
  }

  try {
    const data: unknown = await response.json();
    if (isRecord(data)) {
      if (typeof data.error === "string") {
        rawCode = data.error.trim().toLowerCase();
      }
      if (
        typeof data.retry_after_seconds === "number" &&
        Number.isFinite(data.retry_after_seconds) &&
        data.retry_after_seconds > 0
      ) {
        retryAfterSeconds = Math.ceil(data.retry_after_seconds);
      }
    }
  } catch {
    // Fall through to status-based fallback when body is not JSON.
  }

  return new AuthApiError(
    formatAuthErrorMessage(rawCode, response.status),
    response.status,
    rawCode,
    retryAfterSeconds,
  );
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
    throw await readAuthError(response);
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
    throw await readAuthError(response);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The login response was invalid.");
  }

  clearApiResponseCache();
  return parseUser(data.user);
}

/**
 * Registers a new user. When email verification is enabled, `requiresVerification` is `true`
 * and no session cookie is issued until the user completes verification.
 */
export async function signupWithPassword(input: {
  email: string;
  password: string;
  name?: string;
}): Promise<SignupResult> {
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
    throw await readAuthError(response);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("The signup response was invalid.");
  }

  clearApiResponseCache();
  return {
    user: parseUser(data.user),
    requiresVerification: data.requires_verification === true,
  };
}

// Deduplicates single-use token verification across React StrictMode double-effects so a valid
// token is never consumed twice on initial page load.
const verifyRequestCache = new Map<string, Promise<VerifyEmailResult>>();

/** Consumes a single-use email verification token and establishes a session when configured. */
export function verifyEmailToken(token: string): Promise<VerifyEmailResult> {
  const trimmed = token.trim();
  const existing = verifyRequestCache.get(trimmed);
  if (existing) {
    return existing;
  }

  const request = (async (): Promise<VerifyEmailResult> => {
    const response = await fetch("/api/v1/auth/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: trimmed }),
      cache: "no-store",
    });

    if (!response.ok) {
      throw await readAuthError(response);
    }

    const data: unknown = await response.json();
    if (!isRecord(data)) {
      throw new Error("The verification response was invalid.");
    }

    clearApiResponseCache();
    return {
      user: parseUser(data.user),
      signedIn: data.signed_in === true,
    };
  })().catch((error) => {
    // Allow retries on transient server/network failures; keep terminal 400 token results cached
    // only for the current mount lifecycle.
    if (!(error instanceof AuthApiError) || error.status >= 500) {
      verifyRequestCache.delete(trimmed);
    }
    throw error;
  });

  verifyRequestCache.set(trimmed, request);
  return request;
}

async function postEmailAction(
  endpoint: string,
  email: string,
  fallbackMessage: string,
): Promise<AuthEmailActionResult> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email.trim() }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw await readAuthError(response);
  }

  const data: unknown = await response.json();
  const message =
    isRecord(data) && typeof data.message === "string" && data.message.trim()
      ? data.message.trim()
      : fallbackMessage;

  return { message };
}

/** Requests a new email verification link for an unverified account. */
export function resendVerificationEmail(
  email: string,
): Promise<ResendVerificationResult> {
  return postEmailAction(
    "/api/v1/auth/resend-verification",
    email,
    "If an unverified account exists for that email, a verification link has been sent.",
  );
}

/** Requests a single-use password reset email for the given account address. */
export function requestPasswordReset(
  email: string,
): Promise<AuthEmailActionResult> {
  return postEmailAction(
    "/api/v1/auth/forgot-password",
    email,
    "If an account exists for that email, a password reset link has been sent.",
  );
}

/** Resets a user's password with a single-use reset token and revokes active sessions. */
export async function resetPasswordWithToken(input: {
  token: string;
  password: string;
}): Promise<void> {
  const response = await fetch("/api/v1/auth/reset-password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: input.token.trim(),
      password: input.password,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw await readAuthError(response);
  }

  clearApiResponseCache();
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
    throw await readAuthError(response);
  }
}

export { resolveSafeNextPath } from "./auth-redirect";
