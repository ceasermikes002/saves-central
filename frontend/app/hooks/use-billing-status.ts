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

let snapshot: BillingStoreSnapshot = EMPTY_SNAPSHOT;
let inFlightKey: string | null = null;
let inFlightRequest: Promise<BillingStatusResponse | null> | null = null;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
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
  inFlightKey = null;
  inFlightRequest = null;
  if (snapshot !== EMPTY_SNAPSHOT) {
    snapshot = EMPTY_SNAPSHOT;
    emitChange();
  }
}

async function fetchBillingStatusForUser(
  userKey: string,
  force = false,
): Promise<BillingStatusResponse | null> {
  if (!force && snapshot.userKey === userKey && snapshot.loaded) {
    return snapshot.status;
  }
  if (!force && inFlightRequest && inFlightKey === userKey) {
    return inFlightRequest;
  }

  snapshot = {
    userKey,
    status: snapshot.userKey === userKey ? snapshot.status : null,
    loaded: snapshot.userKey === userKey ? snapshot.loaded : false,
    loading: true,
  };
  emitChange();

  inFlightKey = userKey;
  const request = getBillingStatus()
    .then((data) => {
      if (inFlightKey === userKey) {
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
      if (inFlightKey === userKey) {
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
      if (inFlightKey === userKey) {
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
    void fetchBillingStatusForUser(userKey, false);
  }, [userKey, store.userKey, store.loaded, store.loading]);

  const refresh = useCallback(async () => {
    if (!userKey) return null;
    return fetchBillingStatusForUser(userKey, true);
  }, [userKey]);

  const activeStatus =
    userKey && store.userKey === userKey ? store.status : null;

  return {
    status: activeStatus,
    isPro: activeStatus?.is_pro === true,
    isEarlyAdopter: activeStatus?.subscription?.provider === "early_adopter",
    loaded: Boolean(userKey && store.userKey === userKey && store.loaded),
    loading: Boolean(userKey && store.userKey === userKey && store.loading),
    refresh,
  };
}
