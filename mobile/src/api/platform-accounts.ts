import type {
  DeletePlatformAccountResult,
  LibraryPlatform,
  PlatformAccount,
} from "@saves-central/core";
import { savesCentralApi } from "./client";

/**
 * Lists the signed-in user's platform accounts (`Main` and optional `Alt`).
 * When `platform` is provided, the backend ensures that platform's `Main`
 * account exists before returning.
 */
export async function listPlatformAccounts(
  platform?: LibraryPlatform,
  signal?: AbortSignal,
): Promise<PlatformAccount[]> {
  return savesCentralApi.platformAccounts.list(platform, signal);
}

/**
 * Creates the `Alt` account slot for a platform. Requires an active Pro
 * entitlement (`multi_account`); returns a 402 `ApiRequestError` on Free plans.
 */
export async function createAltPlatformAccount(
  platform: LibraryPlatform,
  label?: string,
): Promise<PlatformAccount> {
  return savesCentralApi.platformAccounts.createAlt(platform, label);
}

/** Renames either a `Main` or `Alt` platform account label. */
export async function renamePlatformAccount(
  accountId: string,
  label: string,
): Promise<PlatformAccount> {
  return savesCentralApi.platformAccounts.rename(accountId, label);
}

/**
 * Permanently deletes an `Alt` platform account and all of its isolated saves,
 * collections, import history, and X connection. Deleting `Main` is rejected.
 */
export async function deletePlatformAccount(
  accountId: string,
): Promise<DeletePlatformAccountResult> {
  return savesCentralApi.platformAccounts.delete(accountId);
}
