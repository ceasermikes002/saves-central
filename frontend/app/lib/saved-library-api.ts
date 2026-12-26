import { buildLoginRedirectPath } from "./auth-redirect";

export interface ApiErrorDetails {
  code?: string | null;
  feature?: string | null;
  managementPlatform?: string | null;
}

export class ApiRequestError extends Error {
  readonly code: string | null;
  readonly feature: string | null;
  readonly managementPlatform: string | null;

  constructor(
    message: string,
    readonly status: number,
    details?: ApiErrorDetails,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.code = details?.code ?? null;
    this.feature = details?.feature ?? null;
    this.managementPlatform = details?.managementPlatform ?? null;
  }
}

/**
 * Extracts structured machine-readable error fields (such as billing gate codes)
 * from a JSON error payload returned by the backend.
 */
export function parseApiErrorDetails(body: unknown): ApiErrorDetails {
  if (!isRecord(body)) return {};
  const code =
    typeof body.code === "string" && body.code.trim().length > 0
      ? body.code.trim()
      : null;
  const feature =
    typeof body.feature === "string" && body.feature.trim().length > 0
      ? body.feature.trim()
      : null;
  const managementPlatform =
    typeof body.management_platform === "string" &&
    body.management_platform.trim().length > 0
      ? body.management_platform.trim()
      : null;
  return { code, feature, managementPlatform };
}

const resultCache = new Map<string, unknown>();
const pendingRequests = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;

/**
 * Shares successful platform-adapter results for the lifetime of this page.
 * The key must include the platform and all request parameters.
 */
export async function cacheRequest<T>(
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  if (resultCache.has(key)) {
    return resultCache.get(key) as T;
  }

  const pendingRequest = pendingRequests.get(key);
  if (pendingRequest) {
    return pendingRequest as Promise<T>;
  }

  const generation = cacheGeneration;
  const request = load().then((data) => {
    if (generation === cacheGeneration) {
      resultCache.set(key, data);
    }
    return data;
  });
  pendingRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (pendingRequests.get(key) === request) {
      pendingRequests.delete(key);
    }
  }
}

/** Removes cached API results, such as after a successful library mutation. */
export function clearApiResponseCache(): void {
  cacheGeneration += 1;
  resultCache.clear();
  pendingRequests.clear();
}

/**
 * Fetches JSON without imposing a platform-specific response shape.
 * The owning platform adapter validates and maps the response.
 */
export async function requestJson(
  url: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store", signal });
  if (response.status === 401 && typeof window !== "undefined") {
    clearApiResponseCache();
    window.location.assign(
      buildLoginRedirectPath(window.location.pathname, window.location.search),
    );
    throw new ApiRequestError("Your session has expired.", 401);
  }
  if (!response.ok) {
    throw new ApiRequestError(
      `The request failed (${response.status}).`,
      response.status,
    );
  }

  return response.json() as Promise<unknown>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}