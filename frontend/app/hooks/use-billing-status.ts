"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  getBillingStatus,
  type BillingStatusResponse,
} from "../lib/billing-api";

interface BillingStoreSnapshot {
  userKey: string | null;
  status: BillingStatusResponse | null;
  loaded: boolean;
  loading: boolean;
}

const EMPTY_SNAPSHOT: BillingStoreSnapshot = {
  userKey: null,
  status: null,
  loaded: false,
  loading: false,
};

/** Minimum interval between automatic tab-focus billing revalidations (30 seconds). */
const VISIBILITY_REVALIDATE_THROTTLE_MS = 30_000;

let snapshot: BillingStoreSnapshot = EMPTY_SNAPSHOT;
let storeGeneration = 0;
let lastRevalidatedAtMs = 0;
let inFlightKey: string | null = null;
let inFlightRequest: Promise<BillingStatusResponse | null> | null = null;
const listeners = new Set<() => void>();
let visibilityListenerAttached = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function handleVisibilityChange(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") {
    return;
  }
  const activeUserKey = snapshot.userKey;
  if (!activeUserKey || inFlightRequest) {
    return;
  }
  if (Date.now() - lastRevalidatedAtMs < VISIBILITY_REVALIDATE_THROTTLE_MS) {
    return;
  }
  void fetchBillingStatusForUser(activeUserKey, { force: true, silent: true });
}

function attachVisibilityListenerIfNeeded(): void {
  if (visibilityListenerAttached || typeof document === "undefined") {
    return;
  }
  document.addEventListener("visibilitychange", handleVisibilityChange);
  visibilityListenerAttached = true;
}

function detachVisibilityListenerIfUnused(): void {
  if (
    !visibilityListenerAttached ||
    listeners.size > 0 ||
    typeof document === "undefined"
  ) {
    return;
  }
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  visibilityListenerAttached = false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attachVisibilityListenerIfNeeded();
  return () => {
    listeners.delete(listener);
    detachVisibilityListenerIfUnused();
  };
}

function getSnapshot(): BillingStoreSnapshot {
  return snapshot;
}

function getServerSnapshot(): BillingStoreSnapshot {
  return EMPTY_SNAPSHOT;
}

function normalizeUserKey(userId: string | number | null | undefined): string | null {
  if (userId === null || userId === undefined) return null;
  const key = String(userId).trim();
  return key.length > 0 ? key : null;
}

/**
 * Pushes a freshly fetched or synced billing status into the shared client store so
 * the sidebar `<ProBadge />`, profile page, and billing page stay immediately in sync.
 */
export function publishBillingStatus(
  status: BillingStatusResponse,
  userId?: string | number | null,
): void {
  const nextUserKey = normalizeUserKey(userId) ?? snapshot.userKey;
  storeGeneration += 1;
  lastRevalidatedAtMs = Date.now();
  snapshot = {
    userKey: nextUserKey,
    status,
    loaded: true,
    loading: false,
  };
  emitChange();
}

/** Clears cached billing status (e.g. on sign-out) to prevent cross-account flashes. */
export function clearBillingStatusCache(): void {
  storeGeneration += 1;
  lastRevalidatedAtMs = 0;
  inFlightKey = null;
  inFlightRequest = null;
  if (snapshot !== EMPTY_SNAPSHOT) {
    snapshot = EMPTY_SNAPSHOT;
    emitChange();
  }
}

async function fetchBillingStatusForUser(
  userKey: string,
  options: { force?: boolean; silent?: boolean } = {},
): Promise<BillingStatusResponse | null> {
  const { force = false, silent = false } = options;

  if (!force && snapshot.userKey === userKey && snapshot.loaded) {
    return snapshot.status;
  }
  if (!force && inFlightRequest && inFlightKey === userKey) {
    return inFlightRequest;
  }

  const requestGeneration = storeGeneration;
  lastRevalidatedAtMs = Date.now();

  if (!silent) {
    snapshot = {
      userKey,
      status: snapshot.userKey === userKey ? snapshot.status : null,
      loaded: snapshot.userKey === userKey ? snapshot.loaded : false,
      loading: true,
    };
    emitChange();
  }

  inFlightKey = userKey;
  const request = getBillingStatus()
    .then((data) => {
      // Ignore stale responses if a newer fetch, publish, or cache clear happened while in flight.
      if (inFlightRequest === request && requestGeneration === storeGeneration) {
        lastRevalidatedAtMs = Date.now();
        snapshot = {
          userKey,
          status: data,
          loaded: true,
          loading: false,
        };
        emitChange();
      }
      return data;
    })
    .catch(() => {
      if (
        !silent &&
        inFlightRequest === request &&
        requestGeneration === storeGeneration
      ) {
        snapshot = {
          userKey,
          status: snapshot.userKey === userKey ? snapshot.status : null,
          loaded: snapshot.userKey === userKey ? snapshot.loaded : false,
          loading: false,
        };
        emitChange();
      }
      return null;
    })
    .finally(() => {
      if (inFlightRequest === request) {
        inFlightKey = null;
        inFlightRequest = null;
      }
    });

  inFlightRequest = request;
  return request;
}

/**
 * Shared, deduplicated client hook for reading the signed-in user's billing status
 * across workspace chrome (`LeftNavigation`, `ProfileSettingsView`, etc.) without
 * redundant `/api/v1/billing/status` requests or layout shifts.
 *
 * Automatically revalidates in the background when the user returns to a visible tab
 * (throttled to at most once every 30 seconds while authenticated) so upgrades or
 * cancellations completed in Polar Portal or on mobile reflect without a page reload.
 */
export function useBillingStatus(userId: string | number | null | undefined) {
  const userKey = normalizeUserKey(userId);
  const store = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!userKey) {
      clearBillingStatusCache();
      return;
    }
    if (store.userKey === userKey && (store.loaded || store.loading)) {
      return;
    }
    void fetchBillingStatusForUser(userKey, { force: false });
  }, [userKey, store.userKey, store.loaded, store.loading]);

  const refresh = useCallback(async () => {
    if (!userKey) return null;
    return fetchBillingStatusForUser(userKey, { force: true });
  }, [userKey]);

  const activeStatus =
    userKey && store.userKey === userKey ? store.status : null;

  return {
    status: activeStatus,
    isPro: activeStatus?.is_pro === true,
    isEarlyAdopter: activeStatus?.subscription?.provider === "early_adopter",
    multiAccountEnabled:
      activeStatus?.entitlements.multi_account_enabled === true,
    loaded: Boolean(userKey && store.userKey === userKey && store.loaded),
    loading: Boolean(userKey && store.userKey === userKey && store.loading),
    refresh,
  };
}

/**
 * Reads the shared client billing store without requiring a `userId` prop.
 * Components inside authenticated workspaces (where `LeftNavigation` populates the store)
 * reuse that cached state with zero extra requests, while falling back to a single fetch
 * if mounted before the sidebar has triggered its load.
 */
export function useSharedBillingStatus() {
  const store = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (store.loaded || store.loading || inFlightRequest) {
      return;
    }
    void fetchBillingStatusForUser(store.userKey ?? "current", { force: false });
  }, [store.loaded, store.loading, store.userKey]);

  const refresh = useCallback(async () => {
    return fetchBillingStatusForUser(store.userKey ?? "current", {
      force: true,
    });
  }, [store.userKey]);

  return {
    status: store.status,
    isPro: store.status?.is_pro === true,
    isEarlyAdopter: store.status?.subscription?.provider === "early_adopter",
    multiAccountEnabled:
      store.status?.entitlements.multi_account_enabled === true,
    loaded: store.loaded,
    loading: store.loading,
    refresh,
  };
}
