"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createAltPlatformAccount,
  deletePlatformAccount,
  listPlatformAccounts,
  renamePlatformAccount,
  type DeletePlatformAccountResult,
  type PlatformAccount,
} from "../lib/platform-accounts-api";
import type { LibraryPlatform } from "../lib/saved-library-types";

// Lightweight cross-component invalidation bus so creating/renaming/deleting an
// Alt account immediately refreshes any mounted switcher or All Saves view.
const accountMutationListeners = new Set<() => void>();

function notifyPlatformAccountsChanged(): void {
  for (const listener of accountMutationListeners) {
    listener();
  }
}

export function syncAccountIdInUrl(accountId: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.delete("accountId");
  if (accountId) {
    url.searchParams.set("account_id", accountId);
  } else {
    url.searchParams.delete("account_id");
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) {
    window.history.replaceState(null, "", next);
  }
}

export interface UsePlatformAccountsOptions {
  /** Scope to a single platform (auto-provisions `main`), or omit for all platforms. */
  platform?: LibraryPlatform;
  /** Optional account UUID from URL query params (e.g. `?account_id=...` or `?accountId=...`). */
  initialAccountId?: string | null;
}

export interface UsePlatformAccountsResult {
  accounts: PlatformAccount[];
  mainAccount: PlatformAccount | null;
  altAccount: PlatformAccount | null;
  selectedAccount: PlatformAccount | null;
  selectedAccountId: string | null;
  /**
   * Account ID to forward to read queries (`useSavedLibrary`, `usePlatformSearch`,
   * `ManualImportFreshness`). Remains `undefined` on initial single-account `main` loads
   * to prevent a redundant double-fetch when `/api/v1/platform-accounts` resolves, while
   * immediately returning the concrete UUID for `alt` accounts or explicit URL targets.
   */
  queryAccountId: string | undefined;
  hasAlt: boolean;
  hasAnyAlt: boolean;
  loading: boolean;
  mutating: boolean;
  error: string | null;
  selectAccount: (accountId: string) => void;
  addAlt: (label?: string) => Promise<PlatformAccount>;
  renameAccount: (accountId: string, label: string) => Promise<PlatformAccount>;
  deleteAlt: (accountId: string) => Promise<DeletePlatformAccountResult>;
  refresh: () => Promise<PlatformAccount[]>;
}

function pickDefaultAccountId(
  accounts: PlatformAccount[],
  preferredId: string | null | undefined,
  currentId: string | null,
): string | null {
  if (preferredId && accounts.some((account) => account.id === preferredId)) {
    return preferredId;
  }
  if (currentId && accounts.some((account) => account.id === currentId)) {
    return currentId;
  }
  const main = accounts.find((account) => account.slot === "main");
  return main?.id ?? accounts[0]?.id ?? null;
}

/**
 * Loads and manages `Main` / `Alt` social media accounts for a single platform or across
 * all platforms (for All Saves). Keeps mounted views synchronized after account mutations.
 */
export function usePlatformAccounts(
  options: UsePlatformAccountsOptions = {},
): UsePlatformAccountsResult {
  const { platform, initialAccountId = null } = options;
  const scopeKey = platform ?? "all";

  const [fetchedState, setFetchedState] = useState<{
    scopeKey: string;
    accounts: PlatformAccount[];
    error: string | null;
  } | null>(null);
  const [selectionState, setSelectionState] = useState<{
    scopeKey: string;
    initialId: string | null;
    accountId: string | null;
  }>({ scopeKey, initialId: initialAccountId, accountId: initialAccountId });
  const [mutating, setMutating] = useState(false);

  const requestSeqRef = useRef(0);

  const accounts = useMemo(
    () => (fetchedState?.scopeKey === scopeKey ? fetchedState.accounts : []),
    [fetchedState, scopeKey],
  );
  const loading = fetchedState?.scopeKey !== scopeKey;
  const error = fetchedState?.scopeKey === scopeKey ? fetchedState.error : null;

  const selectedAccountId = useMemo(() => {
    const hasActiveUserSelection =
      selectionState.scopeKey === scopeKey &&
      selectionState.initialId === initialAccountId;
    const preferred = hasActiveUserSelection
      ? selectionState.accountId
      : initialAccountId;
    if (accounts.length === 0) {
      return preferred ?? initialAccountId;
    }
    return pickDefaultAccountId(accounts, preferred, initialAccountId);
  }, [accounts, initialAccountId, scopeKey, selectionState]);

  const loadAccounts = useCallback(
    async (loadOptions?: { bypassCache?: boolean; preferredId?: string | null }) => {
      const seq = ++requestSeqRef.current;
      try {
        const fetched = await listPlatformAccounts(platform, {
          bypassCache: loadOptions?.bypassCache,
        });
        if (seq !== requestSeqRef.current) return fetched;
        setFetchedState({ scopeKey, accounts: fetched, error: null });
        if (loadOptions?.preferredId !== undefined) {
          setSelectionState({
            scopeKey,
            initialId: initialAccountId,
            accountId: pickDefaultAccountId(
              fetched,
              loadOptions.preferredId,
              null,
            ),
          });
        }
        return fetched;
      } catch (caught: unknown) {
        if (seq !== requestSeqRef.current) return [];
        setFetchedState({
          scopeKey,
          accounts: [],
          error:
            caught instanceof Error
              ? caught.message
              : "Could not load social accounts.",
        });
        return [];
      }
    },
    [initialAccountId, platform, scopeKey],
  );

  useEffect(() => {
    let active = true;
    const seq = ++requestSeqRef.current;

    const runLoad = (bypassCache: boolean) => {
      listPlatformAccounts(platform, { bypassCache })
        .then((fetched) => {
          if (!active || seq !== requestSeqRef.current) return;
          setFetchedState({ scopeKey, accounts: fetched, error: null });
        })
        .catch((caught: unknown) => {
          if (!active || seq !== requestSeqRef.current) return;
          setFetchedState({
            scopeKey,
            accounts: [],
            error:
              caught instanceof Error
                ? caught.message
                : "Could not load social accounts.",
          });
        });
    };

    runLoad(false);
    const handleExternalChange = () => {
      void loadAccounts({ bypassCache: true });
    };
    accountMutationListeners.add(handleExternalChange);
    return () => {
      active = false;
      requestSeqRef.current += 1;
      accountMutationListeners.delete(handleExternalChange);
    };
  }, [platform, scopeKey, loadAccounts]);

  const selectAccount = useCallback(
    (accountId: string) => {
      setSelectionState({ scopeKey, initialId: initialAccountId, accountId });
    },
    [initialAccountId, scopeKey],
  );

  const addAlt = useCallback(
    async (label?: string): Promise<PlatformAccount> => {
      if (!platform) {
        throw new Error("A platform is required to add an Alt account.");
      }
      setMutating(true);
      try {
        const created = await createAltPlatformAccount(platform, label);
        await loadAccounts({ bypassCache: true, preferredId: created.id });
        notifyPlatformAccountsChanged();
        return created;
      } finally {
        setMutating(false);
      }
    },
    [platform, loadAccounts],
  );

  const renameAccount = useCallback(
    async (accountId: string, label: string): Promise<PlatformAccount> => {
      setMutating(true);
      try {
        const updated = await renamePlatformAccount(accountId, label);
        await loadAccounts({ bypassCache: true, preferredId: updated.id });
        notifyPlatformAccountsChanged();
        return updated;
      } finally {
        setMutating(false);
      }
    },
    [loadAccounts],
  );

  const deleteAlt = useCallback(
    async (accountId: string): Promise<DeletePlatformAccountResult> => {
      setMutating(true);
      try {
        const result = await deletePlatformAccount(accountId);
        const refreshed = await loadAccounts({ bypassCache: true, preferredId: null });
        const main = refreshed.find((account) => account.slot === "main");
        if (main) {
          setSelectionState({
            scopeKey,
            initialId: initialAccountId,
            accountId: main.id,
          });
        }
        notifyPlatformAccountsChanged();
        return result;
      } finally {
        setMutating(false);
      }
    },
    [initialAccountId, loadAccounts, scopeKey],
  );

  const refresh = useCallback(
    () => loadAccounts({ bypassCache: true }),
    [loadAccounts],
  );

  const mainAccount = useMemo(
    () =>
      platform
        ? (accounts.find((account) => account.slot === "main") ?? null)
        : null,
    [accounts, platform],
  );

  const altAccount = useMemo(
    () =>
      platform
        ? (accounts.find((account) => account.slot === "alt") ?? null)
        : null,
    [accounts, platform],
  );

  const selectedAccount = useMemo(
    () =>
      accounts.find((account) => account.id === selectedAccountId) ??
      mainAccount ??
      accounts[0] ??
      null,
    [accounts, selectedAccountId, mainAccount],
  );

  const hasAlt = altAccount !== null;
  const hasAnyAlt = useMemo(
    () => accounts.some((account) => account.slot === "alt"),
    [accounts],
  );

  // Keep `queryAccountId` stable as `undefined` for default `main` views (avoiding a
  // second fetch when `main` UUID arrives), while always using the concrete UUID for `alt`
  // or when an explicit `initialAccountId` was requested via URL.
  const queryAccountId = useMemo(() => {
    if (selectedAccount) {
      if (selectedAccount.slot === "alt") {
        return selectedAccount.id;
      }
      if (initialAccountId && selectedAccount.id === initialAccountId) {
        return selectedAccount.id;
      }
      return undefined;
    }
    return initialAccountId ?? undefined;
  }, [selectedAccount, initialAccountId]);

  return {
    accounts,
    mainAccount,
    altAccount,
    selectedAccount,
    selectedAccountId: selectedAccount?.id ?? selectedAccountId,
    queryAccountId,
    hasAlt,
    hasAnyAlt,
    loading,
    mutating,
    error,
    selectAccount,
    addAlt,
    renameAccount,
    deleteAlt,
    refresh,
  };
}
