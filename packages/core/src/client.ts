import {
  isRecord,
  parseAccountOverview,
  parseAiSearchResult,
  parseAllSavesPage,
  parseAuthUser,
  parseBillingStatus,
  parseCollectionItemsPage,
  parseDeleteCollectionResult,
  parseDeletePlatformAccountResult,
  parseLibraryCollectionSummary,
  parseLibraryItem,
  parseManualImportStatus,
  parseMobileAuthResult,
  parsePlatformAccount,
  parsePlatformAccountList,
  parseXConnectionStatus,
  parseXSyncResult,
} from "./parsers";
import {
  OTHER_COLLECTION_ID,
  type AccountOverview,
  type AccountSlot,
  type AiSearchResult,
  type AllSavesCollectionRef,
  type AllSavesPage,
  type AuthUser,
  type BillingErrorCode,
  type BillingFeature,
  type BillingStatus,
  type BillingSyncProvider,
  type CollectionItemsPage,
  type CreateLibraryItemResult,
  type DeleteCollectionResult,
  type DeletePlatformAccountResult,
  type LibraryCollection,
  type LibraryPlatform,
  type ManualImportStatus,
  type MobileAuthResult,
  type PlatformAccount,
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
    rawFeature === "mcp" ||
    rawFeature === "multi_account"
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
  cursor?: string;
  accountId?: string;
  accountSlot?: AccountSlot;
  signal?: AbortSignal;
}

export interface AiSearchOptions {
  accountId?: string;
  accountSlot?: AccountSlot;
  signal?: AbortSignal;
}

export interface CreateItemInput {
  url: string;
  collectionId?: string | null;
  caption?: string | null;
  title?: string | null;
  accountId?: string;
  accountSlot?: AccountSlot;
}

export interface AccountScopedRequestOptions {
  accountId?: string;
  signal?: AbortSignal;
}

export interface ConnectXOptions {
  client?: "web" | "mobile";
  redirectUri?: string;
  accountId?: string;
}

/**
 * Runtime guard for distinguishing a bare `AbortSignal` from an options object
 * without relying on `instanceof` across React Native / Node realms.
 */
function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === "object" &&
    value !== null &&
    "aborted" in value &&
    typeof (value as { aborted: unknown }).aborted === "boolean"
  );
}

function resolveAccountRequestOptions(
  input?: AbortSignal | AccountScopedRequestOptions | string,
): AccountScopedRequestOptions {
  if (!input) return {};
  if (typeof input === "string") return { accountId: input };
  if (isAbortSignal(input)) return { signal: input };
  return input;
}

function buildPlatformAccountQuery(
  platform: LibraryPlatform,
  accountId?: string,
): string {
  const search = new URLSearchParams({ platform });
  if (accountId) {
    search.set("account_id", accountId);
  }
  return search.toString();
}

export type SavesCentralClient = ReturnType<typeof createSavesCentralClient>;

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

    platformAccounts: {
      async list(
        platform?: LibraryPlatform,
        signal?: AbortSignal,
      ): Promise<PlatformAccount[]> {
        const path = platform
          ? `/api/v1/platform-accounts?platform=${encodeURIComponent(platform)}`
          : "/api/v1/platform-accounts";
        const raw = await transport(path, { signal });
        return parsePlatformAccountList(raw);
      },

      async createAlt(
        platform: LibraryPlatform,
        label?: string,
      ): Promise<PlatformAccount> {
        const body: Record<string, unknown> = { platform };
        if (label !== undefined) {
          body.label = label;
        }
        const raw = await transport("/api/v1/platform-accounts", {
          method: "POST",
          body,
        });
        const payload =
          isRecord(raw) && isRecord(raw.account) ? raw.account : raw;
        return parsePlatformAccount(payload);
      },

      async rename(
        accountId: string,
        label: string,
      ): Promise<PlatformAccount> {
        const raw = await transport(
          `/api/v1/platform-accounts/${encodeURIComponent(accountId)}`,
          {
            method: "PATCH",
            body: { label },
          },
        );
        const payload =
          isRecord(raw) && isRecord(raw.account) ? raw.account : raw;
        return parsePlatformAccount(payload);
      },

      async delete(accountId: string): Promise<DeletePlatformAccountResult> {
        const raw = await transport(
          `/api/v1/platform-accounts/${encodeURIComponent(accountId)}`,
          { method: "DELETE" },
        );
        return parseDeletePlatformAccountResult(raw);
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
        if (params.cursor) {
          query.set("cursor", params.cursor);
        }
        if (params.accountId) {
          query.set("account_id", params.accountId);
        }
        if (params.accountSlot) {
          query.set("account_slot", params.accountSlot);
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
        signalOrOptions?: AbortSignal | AiSearchOptions,
      ): Promise<AiSearchResult> {
        const options: AiSearchOptions = isAbortSignal(signalOrOptions)
          ? { signal: signalOrOptions }
          : (signalOrOptions ?? {});
        const body: Record<string, unknown> = {
          query,
          platform: platform && platform !== "all" ? platform : null,
        };
        if (options.accountId) {
          body.account_id = options.accountId;
        }
        if (options.accountSlot) {
          body.account_slot = options.accountSlot;
        }
        const raw = await transport("/api/v1/items/ai-search", {
          method: "POST",
          body,
          signal: options.signal,
        });
        return parseAiSearchResult(raw);
      },

      async createItem(input: CreateItemInput): Promise<CreateLibraryItemResult> {
        const body: Record<string, unknown> = {
          url: input.url,
          collection_id: input.collectionId ?? null,
          caption: input.caption ?? null,
          title: input.title ?? null,
        };
        if (input.accountId) {
          body.account_id = input.accountId;
        }
        if (input.accountSlot) {
          body.account_slot = input.accountSlot;
        }
        const raw = await transport("/api/v1/items", {
          method: "POST",
          body,
        });
        if (!isRecord(raw) || !raw.item) {
          throw new Error("The create-item response was invalid.");
        }
        return {
          item: parseLibraryItem(raw.item),
          created: raw.created !== false,
        };
      },
    },

    collections: {
      async list(
        platform: LibraryPlatform,
        optionsOrSignal?: AbortSignal | AccountScopedRequestOptions | string,
      ): Promise<LibraryCollection[]> {
        const { accountId, signal } =
          resolveAccountRequestOptions(optionsOrSignal);
        const raw = await transport(
          `/api/v1/collections?${buildPlatformAccountQuery(platform, accountId)}`,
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
        accountId?: string,
      ): Promise<LibraryCollection> {
        const raw = await transport(
          `/api/v1/collections?${buildPlatformAccountQuery(platform, accountId)}`,
          {
            method: "POST",
            body: {
              name,
              platform,
              ...(accountId ? { account_id: accountId } : {}),
            },
          },
        );
        const payload = isRecord(raw) && isRecord(raw.collection) ? raw.collection : raw;
        return parseLibraryCollectionSummary(payload, platform);
      },

      async rename(
        platform: LibraryPlatform,
        collectionId: string,
        name: string,
        accountId?: string,
      ): Promise<LibraryCollection> {
        const raw = await transport(
          `/api/v1/collections/${encodeURIComponent(collectionId)}?${buildPlatformAccountQuery(platform, accountId)}`,
          {
            method: "PATCH",
            body: {
              name,
              platform,
              ...(accountId ? { account_id: accountId } : {}),
            },
          },
        );
        return parseLibraryCollectionSummary(raw, platform);
      },

      async delete(
        platform: LibraryPlatform,
        collectionId: string,
        accountId?: string,
      ): Promise<DeleteCollectionResult> {
        const raw = await transport(
          `/api/v1/collections/${encodeURIComponent(collectionId)}?${buildPlatformAccountQuery(platform, accountId)}`,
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
          cursor?: string;
          query?: string;
          accountId?: string;
          signal?: AbortSignal;
          collectionRef?: AllSavesCollectionRef;
        } = {},
      ): Promise<CollectionItemsPage> {
        const search = new URLSearchParams({ platform });
        if (params.page) search.set("page", String(params.page));
        if (params.perPage) search.set("per_page", String(params.perPage));
        if (params.cursor) search.set("cursor", params.cursor);
        if (params.query?.trim()) search.set("q", params.query.trim());
        if (params.accountId) search.set("account_id", params.accountId);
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
        accountId?: string,
      ): Promise<void> {
        const qs = buildPlatformAccountQuery(platform, accountId);
        if (fromCollectionId === OTHER_COLLECTION_ID) {
          await transport(
            `/api/v1/collections/${encodeURIComponent(toCollectionId)}/items?${qs}`,
            {
              method: "POST",
              body: { item_ids: [itemId] },
            },
          );
          return;
        }
        await transport(
          `/api/v1/items/${encodeURIComponent(itemId)}/move?${qs}`,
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
        optionsOrSignal?: AbortSignal | AccountScopedRequestOptions | string,
      ): Promise<ManualImportStatus> {
        const { accountId, signal } =
          resolveAccountRequestOptions(optionsOrSignal);
        const raw = await transport(
          `/api/v1/imports/status?${buildPlatformAccountQuery(platform, accountId)}`,
          { signal },
        );
        return parseManualImportStatus(raw);
      },
    },

    x: {
      async getStatus(
        optionsOrAccountId?: AbortSignal | AccountScopedRequestOptions | string,
      ): Promise<XConnectionStatus> {
        const { accountId, signal } =
          resolveAccountRequestOptions(optionsOrAccountId);
        const path = accountId
          ? `/api/v1/integrations/x/status?account_id=${encodeURIComponent(accountId)}`
          : "/api/v1/integrations/x/status";
        const raw = await transport(path, { signal });
        return parseXConnectionStatus(raw);
      },

      async startConnect(
        clientOrOptions?: "web" | "mobile" | ConnectXOptions,
        redirectUri?: string,
        accountId?: string,
      ): Promise<{ authorizeUrl: string }> {
        const options: ConnectXOptions =
          typeof clientOrOptions === "string"
            ? { client: clientOrOptions, redirectUri, accountId }
            : (clientOrOptions ?? {});
        const body: Record<string, unknown> = {};
        if (options.client) {
          body.client = options.client;
        }
        if (options.redirectUri) {
          body.redirect_uri = options.redirectUri;
        }
        if (options.accountId) {
          body.account_id = options.accountId;
        }
        const raw = await transport("/api/v1/integrations/x/connect", {
          method: "POST",
          body,
        });
        if (!isRecord(raw) || typeof raw.authorize_url !== "string") {
          throw new Error("The X connect response is missing authorize_url.");
        }
        return { authorizeUrl: raw.authorize_url };
      },

      async syncNow(accountId?: string): Promise<XSyncResult> {
        const path = accountId
          ? `/api/v1/integrations/x/sync?account_id=${encodeURIComponent(accountId)}`
          : "/api/v1/integrations/x/sync";
        const raw = await transport(path, {
          method: "POST",
        });
        return parseXSyncResult(raw);
      },

      async disconnect(accountId?: string): Promise<void> {
        const path = accountId
          ? `/api/v1/integrations/x/disconnect?account_id=${encodeURIComponent(accountId)}`
          : "/api/v1/integrations/x/disconnect";
        await transport(path, {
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
