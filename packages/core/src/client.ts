import {
  isRecord,
  parseAccountOverview,
  parseAiSearchResult,
  parseAllSavesPage,
  parseAuthUser,
  parseBillingStatus,
  parseCollectionItemsPage,
  parseDeleteCollectionResult,
  parseLibraryCollectionSummary,
  parseManualImportStatus,
  parseMobileAuthResult,
  parseXConnectionStatus,
  parseXSyncResult,
} from "./parsers";
import {
  OTHER_COLLECTION_ID,
  type AccountOverview,
  type AiSearchResult,
  type AllSavesCollectionRef,
  type AllSavesPage,
  type AuthUser,
  type BillingErrorCode,
  type BillingFeature,
  type BillingStatus,
  type BillingSyncProvider,
  type CollectionItemsPage,
  type DeleteCollectionResult,
  type LibraryCollection,
  type LibraryPlatform,
  type ManualImportStatus,
  type MobileAuthResult,
  type PlatformFilter,
  type XConnectionStatus,
  type XSyncResult,
} from "./types";

const BILLING_ERROR_CODES: ReadonlySet<string> = new Set<BillingErrorCode>([
  "pro_required",
  "ai_search_limit_reached",
  "manual_collection_limit_reached",
]);

/**
 * Structured HTTP API error preserving backend status, machine-readable `code`,
 * and gated `feature` (e.g., `402` with `code: "pro_required"`, `feature: "mobile_share"`).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly feature?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
    feature?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.feature = feature;
  }
}

export interface ParsedApiErrorPayload {
  error: string | null;
  code: string | null;
  feature: string | null;
}

/** Extracts `error`, `code`, and `feature` fields from a JSON error body. */
export function extractApiErrorPayload(payload: unknown): ParsedApiErrorPayload {
  if (!isRecord(payload)) {
    return { error: null, code: null, feature: null };
  }
  return {
    error: typeof payload.error === "string" ? payload.error : null,
    code: typeof payload.code === "string" ? payload.code : null,
    feature: typeof payload.feature === "string" ? payload.feature : null,
  };
}

export interface BillingErrorInfo {
  status: number;
  code: BillingErrorCode;
  feature: BillingFeature | null;
  message: string;
}

/**
 * Inspects an unknown caught error and returns typed billing details when the
 * backend rejected the request due to a plan entitlement or monthly quota limit.
 */
export function getBillingErrorInfo(error: unknown): BillingErrorInfo | null {
  if (!error || typeof error !== "object") return null;

  const candidate = error as {
    status?: unknown;
    code?: unknown;
    feature?: unknown;
    message?: unknown;
  };
  const status = typeof candidate.status === "number" ? candidate.status : 0;
  const code =
    typeof candidate.code === "string" ? candidate.code.trim().toLowerCase() : null;
  const rawFeature =
    typeof candidate.feature === "string"
      ? candidate.feature.trim().toLowerCase()
      : null;
  const message =
    typeof candidate.message === "string" && candidate.message.trim()
      ? candidate.message.trim()
      : "This feature requires Saves Central Pro.";

  const parsedFeature: BillingFeature | null =
    rawFeature === "mobile_share" ||
    rawFeature === "ai_search" ||
    rawFeature === "manual_collections" ||
    rawFeature === "mcp"
      ? rawFeature
      : null;

  if (code && BILLING_ERROR_CODES.has(code)) {
    const typedCode = code as BillingErrorCode;
    const inferredFeature: BillingFeature | null =
      parsedFeature ??
      (typedCode === "ai_search_limit_reached"
        ? "ai_search"
        : typedCode === "manual_collection_limit_reached"
          ? "manual_collections"
          : null);
    return {
      status,
      code: typedCode,
      feature: inferredFeature,
      message,
    };
  }

  if (status === 402) {
    const inferredCode: BillingErrorCode =
      parsedFeature === "ai_search"
        ? "ai_search_limit_reached"
        : parsedFeature === "manual_collections"
          ? "manual_collection_limit_reached"
          : "pro_required";
    return {
      status,
      code: inferredCode,
      feature: parsedFeature,
      message,
    };
  }

  return null;
}

export function isBillingError(error: unknown): boolean {
  return getBillingErrorInfo(error) !== null;
}

export interface HttpTransportRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  unauthenticated?: boolean;
}

export type HttpTransport = (
  path: string,
  options?: HttpTransportRequest,
) => Promise<unknown>;

export interface ListItemsParams {
  platform?: PlatformFilter;
  collectionId?: string;
  query?: string;
  page?: number;
  perPage?: number;
  signal?: AbortSignal;
}

/**
 * Transport-agnostic Saves Central API client.
 *
 * Consumers inject a thin `HttpTransport` (same-origin Next.js cookies on web,
 * or direct Rust backend URL + SecureStore Bearer token on React Native) while
 * sharing all endpoint paths, query serialization, and response validation.
 */
export function createSavesCentralClient(transport: HttpTransport) {
  return {
    mobileAuth: {
      async login(email: string, password: string): Promise<MobileAuthResult> {
        const raw = await transport("/api/v1/auth/mobile/login", {
          method: "POST",
          body: { email, password },
          unauthenticated: true,
        });
        return parseMobileAuthResult(raw);
      },

      async signup(input: {
        email: string;
        password: string;
        name?: string;
      }): Promise<MobileAuthResult> {
        const raw = await transport("/api/v1/auth/mobile/signup", {
          method: "POST",
          body: input,
          unauthenticated: true,
        });
        return parseMobileAuthResult(raw);
      },

      async verifyEmail(token: string): Promise<MobileAuthResult> {
        const raw = await transport(
          `/api/v1/auth/mobile/verify/${encodeURIComponent(token)}`,
          { unauthenticated: true },
        );
        return parseMobileAuthResult(raw);
      },

      async getSession(): Promise<AuthUser> {
        const raw = await transport("/api/v1/auth/mobile/session");
        if (!isRecord(raw)) {
          throw new Error("The session response was invalid.");
        }
        return parseAuthUser(raw.user);
      },

      async logout(): Promise<void> {
        await transport("/api/v1/auth/mobile/logout", { method: "POST" });
      },

      async forgotPassword(email: string): Promise<void> {
        await transport("/api/v1/auth/forgot-password", {
          method: "POST",
          body: { email },
          unauthenticated: true,
        });
      },

      async resendVerification(email: string): Promise<void> {
        await transport("/api/v1/auth/resend-verification", {
          method: "POST",
          body: { email },
          unauthenticated: true,
        });
      },
    },

    account: {
      async getOverview(): Promise<AccountOverview> {
        const raw = await transport("/api/v1/account");
        return parseAccountOverview(raw);
      },

      async updateProfile(
        patch: string | { name?: string | null; image?: string | null },
      ): Promise<AuthUser> {
        const body = typeof patch === "string" ? { name: patch } : patch;
        const raw = await transport("/api/v1/account/profile", {
          method: "PATCH",
          body,
        });
        if (!isRecord(raw)) {
          throw new Error("The profile update response was invalid.");
        }
        return parseAuthUser(raw.user);
      },

      async deleteAccount(confirmation = "DELETE", password?: string): Promise<void> {
        await transport("/api/v1/account", {
          method: "DELETE",
          body: {
            confirmation,
            ...(password ? { password } : {}),
          },
        });
      },
    },

    library: {
      async listItems(params: ListItemsParams = {}): Promise<AllSavesPage> {
        const query = new URLSearchParams();
        if (params.platform && params.platform !== "all") {
          query.set("platform", params.platform);
        }
        if (params.collectionId) {
          query.set("collection_id", params.collectionId);
        }
        if (params.query?.trim()) {
          query.set("q", params.query.trim());
        }
        if (params.page) {
          query.set("page", String(params.page));
        }
        if (params.perPage) {
          query.set("per_page", String(params.perPage));
        }
        const qs = query.toString();
        const raw = await transport(`/api/v1/items${qs ? `?${qs}` : ""}`, {
          signal: params.signal,
        });
        return parseAllSavesPage(raw);
      },

      async aiSearch(
        query: string,
        platform?: PlatformFilter,
        signal?: AbortSignal,
      ): Promise<AiSearchResult> {
        const raw = await transport("/api/v1/items/ai-search", {
          method: "POST",
          body: {
            query,
            platform: platform && platform !== "all" ? platform : null,
          },
          signal,
        });
        return parseAiSearchResult(raw);
      },
    },

    collections: {
      async list(
        platform: LibraryPlatform,
        signal?: AbortSignal,
      ): Promise<LibraryCollection[]> {
        const raw = await transport(
          `/api/v1/collections?platform=${encodeURIComponent(platform)}`,
          { signal },
        );
        const rows = Array.isArray(raw)
          ? raw
          : isRecord(raw) && Array.isArray(raw.collections)
            ? raw.collections
            : null;
        if (!rows) {
          throw new Error(`The ${platform} collections response was invalid.`);
        }
        return rows.map((entry) =>
          parseLibraryCollectionSummary(entry, platform),
        );
      },

      async create(
        platform: LibraryPlatform,
        name: string,
      ): Promise<LibraryCollection> {
        const raw = await transport(
          `/api/v1/collections?platform=${encodeURIComponent(platform)}`,
          {
            method: "POST",
            body: { name, platform },
          },
        );
        const payload = isRecord(raw) && isRecord(raw.collection) ? raw.collection : raw;
        return parseLibraryCollectionSummary(payload, platform);
      },

      async rename(
        platform: LibraryPlatform,
        collectionId: string,
        name: string,
      ): Promise<LibraryCollection> {
        const raw = await transport(
          `/api/v1/collections/${encodeURIComponent(collectionId)}?platform=${encodeURIComponent(platform)}`,
          {
            method: "PATCH",
            body: { name, platform },
          },
        );
        return parseLibraryCollectionSummary(raw, platform);
      },

      async delete(
        platform: LibraryPlatform,
        collectionId: string,
      ): Promise<DeleteCollectionResult> {
        const raw = await transport(
          `/api/v1/collections/${encodeURIComponent(collectionId)}?platform=${encodeURIComponent(platform)}`,
          {
            method: "DELETE",
          },
        );
        return parseDeleteCollectionResult(raw);
      },

      async listItems(
        platform: LibraryPlatform,
        collectionId: string,
        params: {
          page?: number;
          perPage?: number;
          query?: string;
          signal?: AbortSignal;
          collectionRef?: AllSavesCollectionRef;
        } = {},
      ): Promise<CollectionItemsPage> {
        const search = new URLSearchParams({ platform });
        if (params.page) search.set("page", String(params.page));
        if (params.perPage) search.set("per_page", String(params.perPage));
        if (params.query?.trim()) search.set("q", params.query.trim());
        const raw = await transport(
          `/api/v1/collections/${encodeURIComponent(collectionId)}/items?${search.toString()}`,
          { signal: params.signal },
        );
        return parseCollectionItemsPage(raw, platform, params.collectionRef);
      },

      async moveItem(
        platform: LibraryPlatform,
        itemId: string,
        fromCollectionId: string,
        toCollectionId: string,
      ): Promise<void> {
        if (fromCollectionId === OTHER_COLLECTION_ID) {
          await transport(
            `/api/v1/collections/${encodeURIComponent(toCollectionId)}/items?platform=${encodeURIComponent(platform)}`,
            {
              method: "POST",
              body: { item_ids: [itemId] },
            },
          );
          return;
        }
        await transport(
          `/api/v1/items/${encodeURIComponent(itemId)}/move?platform=${encodeURIComponent(platform)}`,
          {
            method: "POST",
            body: {
              from_collection_id: fromCollectionId,
              to_collection_id: toCollectionId,
            },
          },
        );
      },
    },

    imports: {
      async getStatus(
        platform: LibraryPlatform,
        signal?: AbortSignal,
      ): Promise<ManualImportStatus> {
        const raw = await transport(
          `/api/v1/imports/status?platform=${encodeURIComponent(platform)}`,
          { signal },
        );
        return parseManualImportStatus(raw);
      },
    },

    x: {
      async getStatus(): Promise<XConnectionStatus> {
        const raw = await transport("/api/v1/integrations/x/status");
        return parseXConnectionStatus(raw);
      },

      async startConnect(
        client: "web" | "mobile",
        redirectUri?: string,
      ): Promise<{ authorizeUrl: string }> {
        const raw = await transport("/api/v1/integrations/x/connect", {
          method: "POST",
          body: {
            client,
            ...(redirectUri ? { redirect_uri: redirectUri } : {}),
          },
        });
        if (!isRecord(raw) || typeof raw.authorize_url !== "string") {
          throw new Error("The X connect response is missing authorize_url.");
        }
        return { authorizeUrl: raw.authorize_url };
      },

      async syncNow(): Promise<XSyncResult> {
        const raw = await transport("/api/v1/integrations/x/sync", {
          method: "POST",
        });
        return parseXSyncResult(raw);
      },

      async disconnect(): Promise<void> {
        await transport("/api/v1/integrations/x/disconnect", {
          method: "DELETE",
        });
      },
    },

    billing: {
      async getStatus(signal?: AbortSignal): Promise<BillingStatus> {
        const raw = await transport("/api/v1/billing/status", { signal });
        return parseBillingStatus(raw);
      },

      async sync(provider?: BillingSyncProvider): Promise<BillingStatus> {
        const raw = await transport("/api/v1/billing/sync", {
          method: "POST",
          body: provider ? { provider } : {},
        });
        return parseBillingStatus(raw);
      },
    },
  };
}
