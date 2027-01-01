import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Allow Node's native TypeScript runner to resolve extensionless relative
// imports used by `packages/core/src/` (configured for `moduleResolution: "bundler"`).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.ts`);
      if (existsSync(candidate)) {
        return {
          url: pathToFileURL(candidate).href,
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  createSavesCentralClient,
  OTHER_COLLECTION_ID,
  parseAccountOverview,
  parseDeletePlatformAccountResult,
  parseLibraryCollectionSummary,
  parseLibraryItem,
  parseManualImportStatus,
  parsePlatformAccount,
  parsePlatformAccountList,
  parseXConnectionStatus,
} = await import("../src/index.ts");

interface RecordedCall {
  path: string;
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

function createMockClient(
  responder: (call: RecordedCall) => unknown = () => ({}),
) {
  const calls: RecordedCall[] = [];
  const client = createSavesCentralClient(async (reqPath, options) => {
    const record: RecordedCall = {
      path: reqPath,
      method: options?.method,
      body: options?.body,
      signal: options?.signal,
    };
    calls.push(record);
    return responder(record);
  });
  return { client, calls };
}

function sampleAccountPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: "acc-main-1",
    platform: "tiktok",
    slot: "main",
    label: "Main",
    item_count: 42,
    collection_count: 4,
    created_at: "2027-01-01T00:00:00Z",
    ...overrides,
  };
}

function sampleItemPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: "item-1",
    platform: "tiktok",
    url: "https://www.tiktok.com/@creator/video/1234567890",
    canonical_url: "https://www.tiktok.com/@creator/video/1234567890",
    collections: [],
    hashtags: [],
    ...overrides,
  };
}

describe("platform account parsers", () => {
  it("parsePlatformAccount parses snake_case and camelCase payloads", () => {
    const snake = parsePlatformAccount(sampleAccountPayload());
    assert.deepEqual(snake, {
      id: "acc-main-1",
      platform: "tiktok",
      slot: "main",
      label: "Main",
      itemCount: 42,
      collectionCount: 4,
      createdAt: "2027-01-01T00:00:00Z",
    });

    const camel = parsePlatformAccount({
      id: "acc-alt-2",
      platform: "instagram",
      slot: "ALT",
      label: "  @creator  ",
      itemCount: 7,
      collectionCount: 2,
      createdAt: "2027-01-02T12:00:00Z",
    });
    assert.deepEqual(camel, {
      id: "acc-alt-2",
      platform: "instagram",
      slot: "alt",
      label: "@creator",
      itemCount: 7,
      collectionCount: 2,
      createdAt: "2027-01-02T12:00:00Z",
    });
  });

  it("parsePlatformAccount rejects invalid records, slots, platforms, and empty strings", () => {
    assert.throws(() => parsePlatformAccount(null), /invalid/i);
    assert.throws(
      () => parsePlatformAccount(sampleAccountPayload({ slot: "tertiary" })),
      /slot/i,
    );
    assert.throws(
      () => parsePlatformAccount(sampleAccountPayload({ platform: "reddit" })),
      /platform/i,
    );
    assert.throws(
      () => parsePlatformAccount(sampleAccountPayload({ id: "   " })),
      /platform account ID/i,
    );
    assert.throws(
      () => parsePlatformAccount(sampleAccountPayload({ label: "" })),
      /platform account label/i,
    );
  });

  it("parsePlatformAccountList accepts bare arrays and { accounts } envelopes", () => {
    const rawList = [
      sampleAccountPayload(),
      sampleAccountPayload({ id: "acc-alt-1", slot: "alt", label: "Work" }),
    ];

    const fromArray = parsePlatformAccountList(rawList);
    const fromEnvelope = parsePlatformAccountList({ accounts: rawList });

    assert.equal(fromArray.length, 2);
    assert.deepEqual(fromEnvelope, fromArray);
    assert.equal(fromEnvelope[1]?.slot, "alt");
    assert.equal(fromEnvelope[1]?.label, "Work");

    assert.throws(() => parsePlatformAccountList({}), /invalid/i);
    assert.throws(() => parsePlatformAccountList("bad"), /invalid/i);
  });

  it("parseDeletePlatformAccountResult parses cascade counts and validates fields", () => {
    const parsed = parseDeletePlatformAccountResult({
      deleted_account_id: "acc-alt-9",
      platform: "x",
      deleted_items: 18,
      deleted_collections: 3,
    });
    assert.deepEqual(parsed, {
      deletedAccountId: "acc-alt-9",
      platform: "x",
      deletedItems: 18,
      deletedCollections: 3,
    });

    const camel = parseDeletePlatformAccountResult({
      deletedAccountId: "acc-alt-10",
      platform: "youtube",
      deletedItems: -5,
      deletedCollections: 1,
    });
    assert.deepEqual(camel, {
      deletedAccountId: "acc-alt-10",
      platform: "youtube",
      deletedItems: 0,
      deletedCollections: 1,
    });

    assert.throws(() => parseDeletePlatformAccountResult(null), /invalid/i);
    assert.throws(
      () =>
        parseDeletePlatformAccountResult({
          deleted_account_id: "  ",
          platform: "x",
        }),
      /deleted_account_id/i,
    );
  });
});

describe("backward-compatible account field parsing", () => {
  it("parseLibraryItem parses optional account metadata and tolerates omission", () => {
    const legacy = parseLibraryItem(sampleItemPayload());
    assert.equal(legacy.platformAccountId, null);
    assert.equal(legacy.accountSlot, null);
    assert.equal(legacy.accountLabel, null);

    const scoped = parseLibraryItem(
      sampleItemPayload({
        platform_account_id: "acc-alt-1",
        account_slot: "alt",
        account_label: "Creator",
      }),
    );
    assert.equal(scoped.platformAccountId, "acc-alt-1");
    assert.equal(scoped.accountSlot, "alt");
    assert.equal(scoped.accountLabel, "Creator");
  });

  it("parseLibraryCollectionSummary parses optional platform_account_id", () => {
    const legacy = parseLibraryCollectionSummary(
      { id: "col-1", name: "Favorites", source: "manual", item_count: 5 },
      "instagram",
    );
    assert.equal(legacy.platformAccountId, null);

    const scoped = parseLibraryCollectionSummary(
      {
        id: "col-2",
        name: "Recipes",
        source: "import",
        item_count: 9,
        platform_account_id: "acc-main-ig",
      },
      "instagram",
    );
    assert.equal(scoped.platformAccountId, "acc-main-ig");
  });

  it("parseXConnectionStatus parses optional account metadata", () => {
    const legacy = parseXConnectionStatus({
      configured: true,
      connected: true,
      x_username: "main_handle",
    });
    assert.equal(legacy.accountId, null);
    assert.equal(legacy.accountSlot, null);
    assert.equal(legacy.accountLabel, null);

    const scoped = parseXConnectionStatus({
      configured: true,
      connected: true,
      x_username: "alt_handle",
      account_id: "acc-x-alt",
      account_slot: "alt",
      account_label: "Alt X",
    });
    assert.equal(scoped.accountId, "acc-x-alt");
    assert.equal(scoped.accountSlot, "alt");
    assert.equal(scoped.accountLabel, "Alt X");
  });

  it("parseManualImportStatus parses optional account_id", () => {
    const legacy = parseManualImportStatus({
      platform: "pinterest",
      has_import: true,
      total_saved_items: 12,
    });
    assert.equal(legacy.accountId, null);

    const scoped = parseManualImportStatus({
      platform: "pinterest",
      has_import: true,
      total_saved_items: 4,
      account_id: "acc-pin-alt",
    });
    assert.equal(scoped.accountId, "acc-pin-alt");
  });

  it("parseAccountOverview defaults missing platform_accounts to [] and parses present accounts", () => {
    const baseOverview = {
      user: { id: 1, email: "user@example.com", name: "User" },
      has_password: true,
      stats: {
        instagram_items: 10,
        instagram_collections: 2,
        x_items: 0,
        x_collections: 0,
        youtube_items: 0,
        youtube_collections: 0,
        pinterest_items: 0,
        pinterest_collections: 0,
        tiktok_items: 5,
        tiktok_collections: 1,
        x_connected: false,
      },
    };

    const legacy = parseAccountOverview(baseOverview);
    assert.deepEqual(legacy.platformAccounts, []);

    const withAccounts = parseAccountOverview({
      ...baseOverview,
      platform_accounts: [
        sampleAccountPayload({ platform: "instagram", id: "acc-ig-main" }),
        sampleAccountPayload({
          platform: "tiktok",
          id: "acc-tt-alt",
          slot: "alt",
          label: "Alt TikTok",
        }),
      ],
    });
    assert.equal(withAccounts.platformAccounts.length, 2);
    assert.equal(withAccounts.platformAccounts[0]?.id, "acc-ig-main");
    assert.equal(withAccounts.platformAccounts[1]?.slot, "alt");
    assert.equal(withAccounts.platformAccounts[1]?.label, "Alt TikTok");
  });
});

describe("SavesCentralClient multi-account serialization", () => {
  it("serializes platformAccounts CRUD endpoints", async () => {
    const controller = new AbortController();
    const { client, calls } = createMockClient((call) => {
      if (call.method === "DELETE") {
        return {
          deleted_account_id: "acc/special",
          platform: "tiktok",
          deleted_items: 3,
          deleted_collections: 1,
        };
      }
      if (call.method === "POST") {
        return {
          account: sampleAccountPayload({
            id: "acc-new",
            slot: "alt",
            label: "Creator",
          }),
        };
      }
      if (call.method === "PATCH") {
        return sampleAccountPayload({
          id: "acc/special",
          slot: "alt",
          label: "Renamed",
        });
      }
      return { accounts: [sampleAccountPayload()] };
    });

    const all = await client.platformAccounts.list();
    assert.equal(all.length, 1);
    assert.equal(calls[0]?.path, "/api/v1/platform-accounts");

    await client.platformAccounts.list("instagram", controller.signal);
    assert.equal(calls[1]?.path, "/api/v1/platform-accounts?platform=instagram");
    assert.equal(calls[1]?.signal, controller.signal);

    const created = await client.platformAccounts.createAlt("tiktok", "Creator");
    assert.equal(created.slot, "alt");
    assert.equal(created.label, "Creator");
    assert.equal(calls[2]?.path, "/api/v1/platform-accounts");
    assert.equal(calls[2]?.method, "POST");
    assert.deepEqual(calls[2]?.body, { platform: "tiktok", label: "Creator" });

    await client.platformAccounts.createAlt("x");
    assert.deepEqual(calls[3]?.body, { platform: "x" });

    const renamed = await client.platformAccounts.rename("acc/special", "Renamed");
    assert.equal(renamed.label, "Renamed");
    assert.equal(calls[4]?.path, "/api/v1/platform-accounts/acc%2Fspecial");
    assert.equal(calls[4]?.method, "PATCH");
    assert.deepEqual(calls[4]?.body, { label: "Renamed" });

    const deleted = await client.platformAccounts.delete("acc/special");
    assert.equal(deleted.deletedAccountId, "acc/special");
    assert.equal(deleted.deletedItems, 3);
    assert.equal(calls[5]?.path, "/api/v1/platform-accounts/acc%2Fspecial");
    assert.equal(calls[5]?.method, "DELETE");
  });

  it("serializes account_id, account_slot, and cursor on library methods", async () => {
    const controller = new AbortController();
    const { client, calls } = createMockClient((call) => {
      if (call.path.startsWith("/api/v1/items/ai-search")) {
        return {
          query: "coffee",
          answer: "Found 1",
          matches: [],
          counts: {},
          searched_count: 1,
          total_count: 1,
          model: "gemini",
        };
      }
      if (call.method === "POST" && call.path === "/api/v1/items") {
        return {
          created: true,
          item: sampleItemPayload({
            platform_account_id: "acc-tt-alt",
            account_slot: "alt",
            account_label: "Alt",
          }),
        };
      }
      return {
        items: [sampleItemPayload()],
        counts: {},
        pagination: { page: 1, per_page: 20, total_items: 1, total_pages: 1 },
      };
    });

    await client.library.listItems({
      platform: "tiktok",
      collectionId: "col-1",
      query: "ramen",
      page: 2,
      perPage: 25,
      cursor: "cur-abc",
      accountId: "acc-tt-alt",
      accountSlot: "alt",
      signal: controller.signal,
    });
    assert.equal(
      calls[0]?.path,
      "/api/v1/items?platform=tiktok&collection_id=col-1&q=ramen&page=2&per_page=25&cursor=cur-abc&account_id=acc-tt-alt&account_slot=alt",
    );
    assert.equal(calls[0]?.signal, controller.signal);

    // Existing 3-arg AbortSignal signature stays backward-compatible.
    await client.library.aiSearch("coffee", "all", controller.signal);
    assert.deepEqual(calls[1]?.body, { query: "coffee", platform: null });
    assert.equal(calls[1]?.signal, controller.signal);

    // Options object threads account_id / account_slot / signal cleanly.
    await client.library.aiSearch("coffee", "tiktok", {
      accountId: "acc-tt-alt",
      accountSlot: "alt",
      signal: controller.signal,
    });
    assert.deepEqual(calls[2]?.body, {
      query: "coffee",
      platform: "tiktok",
      account_id: "acc-tt-alt",
      account_slot: "alt",
    });
    assert.equal(calls[2]?.signal, controller.signal);

    const saved = await client.library.createItem({
      url: "https://www.tiktok.com/@creator/video/1234567890",
      collectionId: "col-alt",
      caption: "Great recipe",
      title: "Ramen",
      accountId: "acc-tt-alt",
      accountSlot: "alt",
    });
    assert.equal(saved.created, true);
    assert.equal(saved.item.platformAccountId, "acc-tt-alt");
    assert.deepEqual(calls[3]?.body, {
      url: "https://www.tiktok.com/@creator/video/1234567890",
      collection_id: "col-alt",
      caption: "Great recipe",
      title: "Ramen",
      account_id: "acc-tt-alt",
      account_slot: "alt",
    });
  });

  it("serializes account_id across collections, imports, and X endpoints while keeping legacy signatures", async () => {
    const controller = new AbortController();
    const { client, calls } = createMockClient((call) => {
      if (call.path.startsWith("/api/v1/collections?") && !call.method) {
        return [
          {
            id: "col-1",
            name: "Saved",
            source: "manual",
            item_count: 2,
            platform_account_id: "acc-1",
          },
        ];
      }
      if (call.path.includes("/collections/col-1/items?")) {
        return {
          items: [],
          pagination: { page: 1, per_page: 20, total_items: 0, total_pages: 1 },
        };
      }
      if (call.method === "DELETE" && call.path.includes("/collections/")) {
        return { deleted_collection_id: "col-1", returned_to_other_count: 1 };
      }
      if (
        (call.method === "POST" || call.method === "PATCH") &&
        call.path.includes("/collections")
      ) {
        return {
          id: "col-1",
          name: "Saved",
          source: "manual",
          item_count: 0,
          platform_account_id: "acc-1",
        };
      }
      if (call.path.startsWith("/api/v1/imports/status")) {
        return {
          platform: "instagram",
          has_import: true,
          total_saved_items: 5,
          account_id: "acc-ig-alt",
        };
      }
      if (call.path.startsWith("/api/v1/integrations/x/status")) {
        return { configured: true, connected: false, account_id: "acc-x-alt" };
      }
      if (call.path.startsWith("/api/v1/integrations/x/connect")) {
        return { authorize_url: "https://x.com/i/oauth2/authorize?state=1" };
      }
      if (call.path.startsWith("/api/v1/integrations/x/sync")) {
        return { batch_id: "batch-1", status: "completed" };
      }
      return {};
    });

    // Collections: legacy signal, string accountId, and options object.
    await client.collections.list("instagram", controller.signal);
    assert.equal(calls[0]?.path, "/api/v1/collections?platform=instagram");
    assert.equal(calls[0]?.signal, controller.signal);

    await client.collections.list("instagram", "acc-ig-alt");
    assert.equal(
      calls[1]?.path,
      "/api/v1/collections?platform=instagram&account_id=acc-ig-alt",
    );

    await client.collections.list("instagram", {
      accountId: "acc-ig-alt",
      signal: controller.signal,
    });
    assert.equal(
      calls[2]?.path,
      "/api/v1/collections?platform=instagram&account_id=acc-ig-alt",
    );
    assert.equal(calls[2]?.signal, controller.signal);

    await client.collections.create("instagram", "Travel", "acc-ig-alt");
    assert.equal(
      calls[3]?.path,
      "/api/v1/collections?platform=instagram&account_id=acc-ig-alt",
    );
    assert.deepEqual(calls[3]?.body, {
      name: "Travel",
      platform: "instagram",
      account_id: "acc-ig-alt",
    });

    await client.collections.rename("instagram", "col-1", "Trips", "acc-ig-alt");
    assert.equal(
      calls[4]?.path,
      "/api/v1/collections/col-1?platform=instagram&account_id=acc-ig-alt",
    );
    assert.deepEqual(calls[4]?.body, {
      name: "Trips",
      platform: "instagram",
      account_id: "acc-ig-alt",
    });

    await client.collections.delete("instagram", "col-1", "acc-ig-alt");
    assert.equal(
      calls[5]?.path,
      "/api/v1/collections/col-1?platform=instagram&account_id=acc-ig-alt",
    );

    await client.collections.listItems("instagram", "col-1", {
      page: 1,
      perPage: 10,
      cursor: "c1",
      accountId: "acc-ig-alt",
    });
    assert.equal(
      calls[6]?.path,
      "/api/v1/collections/col-1/items?platform=instagram&page=1&per_page=10&cursor=c1&account_id=acc-ig-alt",
    );

    await client.collections.moveItem(
      "instagram",
      "item-9",
      OTHER_COLLECTION_ID,
      "col-1",
      "acc-ig-alt",
    );
    assert.equal(
      calls[7]?.path,
      "/api/v1/collections/col-1/items?platform=instagram&account_id=acc-ig-alt",
    );

    // Manual import status: legacy signal vs accountId.
    await client.imports.getStatus("instagram", controller.signal);
    assert.equal(calls[8]?.path, "/api/v1/imports/status?platform=instagram");
    assert.equal(calls[8]?.signal, controller.signal);

    await client.imports.getStatus("instagram", "acc-ig-alt");
    assert.equal(
      calls[9]?.path,
      "/api/v1/imports/status?platform=instagram&account_id=acc-ig-alt",
    );

    // X integration: status, connect (legacy + options), sync, disconnect.
    await client.x.getStatus();
    assert.equal(calls[10]?.path, "/api/v1/integrations/x/status");

    await client.x.getStatus("acc-x-alt");
    assert.equal(
      calls[11]?.path,
      "/api/v1/integrations/x/status?account_id=acc-x-alt",
    );

    await client.x.startConnect("mobile", "savescentral://x-callback");
    assert.deepEqual(calls[12]?.body, {
      client: "mobile",
      redirect_uri: "savescentral://x-callback",
    });

    await client.x.startConnect({
      client: "mobile",
      redirectUri: "savescentral://x-callback",
      accountId: "acc-x-alt",
    });
    assert.deepEqual(calls[13]?.body, {
      client: "mobile",
      redirect_uri: "savescentral://x-callback",
      account_id: "acc-x-alt",
    });

    await client.x.syncNow("acc-x-alt");
    assert.equal(
      calls[14]?.path,
      "/api/v1/integrations/x/sync?account_id=acc-x-alt",
    );
    assert.equal(calls[14]?.method, "POST");

    await client.x.disconnect("acc-x-alt");
    assert.equal(
      calls[15]?.path,
      "/api/v1/integrations/x/disconnect?account_id=acc-x-alt",
    );
    assert.equal(calls[15]?.method, "DELETE");
  });
});
