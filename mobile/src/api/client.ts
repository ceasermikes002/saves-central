import * as SecureStore from "expo-secure-store";
import {
  ApiError,
  createSavesCentralClient,
  extractApiErrorPayload,
  formatAuthErrorMessage,
  type HttpTransportRequest,
} from "@saves-central/core";
import { API_BASE_URL } from "./config";

const SESSION_TOKEN_KEY = "saves_central.session_token";

export class ApiRequestError extends ApiError {
  constructor(
    message: string,
    status: number,
    code?: string,
    feature?: string,
  ) {
    super(message, status, code, feature);
    this.name = "ApiRequestError";
  }
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export async function getStoredSessionToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function setStoredSessionToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(SESSION_TOKEN_KEY, token);
}

export async function clearStoredSessionToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SESSION_TOKEN_KEY);
  } catch {
    // Ignore storage cleanup failures on sign-out.
  }
}

/**
 * Direct JSON HTTP transport targeting the Rust Axum backend.
 *
 * Uses explicit Keychain/Keystore Bearer tokens (`Authorization: Bearer ...`)
 * instead of the native OS cookie jar so sessions behave consistently across
 * iOS, Android, and OAuth WebViews.
 */
export async function apiRequest<T = unknown>(
  path: string,
  options: HttpTransportRequest = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (!options.unauthenticated) {
    const token = await getStoredSessionToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (caught) {
    if (options.signal?.aborted) {
      throw caught;
    }
    const hint = __DEV__
      ? `Can't reach the server at ${API_BASE_URL}. Make sure the Rust backend is running on port 8080 and your device is on the same network.`
      : "Can't connect to the server. Check your internet connection and try again.";
    throw new ApiRequestError(hint, 0, "network_error");
  }

  if (response.status === 401 && !options.unauthenticated) {
    await clearStoredSessionToken();
    unauthorizedListeners.forEach((listener) => listener());
    throw new ApiRequestError("Your session has expired.", 401);
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (response.status === 404 && path.startsWith("/api/v1/auth/mobile")) {
      throw new ApiRequestError(
        `Mobile auth endpoint not found on ${API_BASE_URL}. Restart/deploy the updated Rust backend so /api/v1/auth/mobile routes are active.`,
        404,
        "mobile_auth_not_found",
      );
    }
    const { error: rawError, code: rawCode, feature: rawFeature } =
      extractApiErrorPayload(parsed);
    const message = path.startsWith("/api/v1/auth")
      ? formatAuthErrorMessage(rawError, response.status)
      : rawError || `Request failed (${response.status}).`;
    const code = rawCode ?? rawError?.trim().toLowerCase();
    throw new ApiRequestError(
      message,
      response.status,
      code,
      rawFeature ?? undefined,
    );
  }

  return parsed as T;
}

/** Shared typed Saves Central client bound to the mobile Bearer transport. */
export const savesCentralApi = createSavesCentralClient(apiRequest);
