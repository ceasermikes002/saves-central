import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import {
  USE_PREVIEW_DATA,
  fetchBillingStatus,
  syncBillingStatus,
} from "@/api";
import { createMobileBillingAdapter } from "@/features/billing/adapter-factory";
import type { MobileBillingPackage } from "@/features/billing/types";
import type { BillingStatus, BillingSyncProvider } from "@/types";
import { useAuth } from "./auth-context";
import { PREVIEW_BILLING_STATUS } from "./preview-data";

/** Minimum interval between automatic foreground billing refreshes. */
const FOREGROUND_REFRESH_COOLDOWN_MS = 30_000;

/** Debounce window for RevenueCat `CustomerInfoUpdateListener` backend syncs. */
const CUSTOMER_INFO_SYNC_DEBOUNCE_MS = 1_500;

export interface PurchaseProOutcome {
  purchased: boolean;
  cancelled: boolean;
  error?: string;
}

export interface RestorePurchasesOutcome {
  restored: boolean;
  message: string;
}

interface BillingContextValue {
  status: BillingStatus | null;
  loaded: boolean;
  loading: boolean;
  syncing: boolean;
  purchasing: boolean;
  restoring: boolean;
  error: string | null;
  packages: MobileBillingPackage[];
  iapConfigured: boolean;
  iapAvailable: boolean;
  iapUnavailableReason: string | null;
  isPro: boolean;
  canUseMobileShare: boolean;
  isManagedOnWeb: boolean;
  isEarlyAdopter: boolean;
  refreshBilling: () => Promise<BillingStatus | null>;
  syncBilling: (provider?: BillingSyncProvider) => Promise<BillingStatus | null>;
  purchasePro: (pkg?: MobileBillingPackage) => Promise<PurchaseProOutcome>;
  restorePurchases: () => Promise<RestorePurchasesOutcome>;
  openSubscriptionManagement: () => Promise<void>;
}

const BillingContext = createContext<BillingContextValue | null>(null);

export function BillingProvider({ children }: { children: React.ReactNode }) {
  const { user, hydrated } = useAuth();
  const adapterRef = useRef(createMobileBillingAdapter());
  const purchasingRef = useRef(false);
  const restoringRef = useRef(false);
  const listenerSyncInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const appStateRef = useRef<string>(AppState.currentState ?? "active");

  const [status, setStatus] = useState<BillingStatus | null>(
    USE_PREVIEW_DATA ? PREVIEW_BILLING_STATUS : null,
  );
  const [loaded, setLoaded] = useState(USE_PREVIEW_DATA);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [packages, setPackages] = useState<MobileBillingPackage[]>([]);
  const [iapConfigured, setIapConfigured] = useState(false);
  const [iapUnavailableReason, setIapUnavailableReason] = useState<
    string | null
  >(() => adapterRef.current.getUnavailableReason());

  const refreshBilling = useCallback(async (): Promise<BillingStatus | null> => {
    if (USE_PREVIEW_DATA) {
      setStatus(PREVIEW_BILLING_STATUS);
      setLoaded(true);
      setError(null);
      return PREVIEW_BILLING_STATUS;
    }
    if (!user) return null;

    setLoading(true);
    setError(null);
    try {
      const next = await fetchBillingStatus();
      lastRefreshAtRef.current = Date.now();
      setStatus(next);
      return next;
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load your subscription status.",
      );
      return null;
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [user]);

  const syncBilling = useCallback(
    async (provider?: BillingSyncProvider): Promise<BillingStatus | null> => {
      if (USE_PREVIEW_DATA) {
        setStatus(PREVIEW_BILLING_STATUS);
        return PREVIEW_BILLING_STATUS;
      }
      if (!user) return null;

      setSyncing(true);
      setError(null);
      try {
        const next = await syncBillingStatus(provider);
        lastRefreshAtRef.current = Date.now();
        setStatus(next);
        setLoaded(true);
        return next;
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not sync billing status.",
        );
        return null;
      } finally {
        setSyncing(false);
      }
    },
    [user],
  );

  // Hydrate billing state and configure RevenueCat with `String(user.id)` on sign-in,
  // and cleanly clear state + log out of RevenueCat on sign-out.
  useEffect(() => {
    if (USE_PREVIEW_DATA) return;
    if (!hydrated) return;

    const adapter = adapterRef.current;

    if (!user) {
      lastRefreshAtRef.current = 0;
      setStatus(null);
      setPackages([]);
      setError(null);
      setLoaded(false);
      setLoading(false);
      setIapConfigured(false);
      adapter.logOut().catch(() => {});
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function bootstrapBillingForUser(userId: string) {
      setLoading(true);
      setError(null);

      const statusPromise = fetchBillingStatus(controller.signal)
        .then((next) => {
          if (active) {
            lastRefreshAtRef.current = Date.now();
            setStatus(next);
          }
        })
        .catch((caught) => {
          if (!active || controller.signal.aborted) return;
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load your subscription status.",
          );
        })
        .finally(() => {
          if (active) {
            setLoading(false);
            setLoaded(true);
          }
        });

      const iapPromise = adapter
        .configure(userId)
        .then(async (configured) => {
          if (!active) return;
          setIapConfigured(configured);
          setIapUnavailableReason(adapter.getUnavailableReason());
          if (configured) {
            const available = await adapter
              .getAvailablePackages()
              .catch(() => [] as MobileBillingPackage[]);
            if (active) {
              setPackages(available);
            }
          } else {
            setPackages([]);
          }
        })
        .catch(() => {
          if (!active) return;
          setIapConfigured(false);
          setPackages([]);
          setIapUnavailableReason(adapter.getUnavailableReason());
        });

      await Promise.all([statusPromise, iapPromise]);
    }

    void bootstrapBillingForUser(String(user.id));

    return () => {
      active = false;
      controller.abort();
    };
  }, [hydrated, user]);

  // Listen for out-of-band RevenueCat entitlement changes (background renewals,
  // deferred Ask to Buy approvals, StoreKit updates) and push a debounced sync
  // to the backend while signed in.
  useEffect(() => {
    if (USE_PREVIEW_DATA || !user || !iapConfigured) return;

    let active = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const adapter = adapterRef.current;

    const unsubscribe = adapter.onCustomerInfoUpdated(() => {
      if (!active || purchasingRef.current || restoringRef.current) {
        return;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (
          !active ||
          purchasingRef.current ||
          restoringRef.current ||
          listenerSyncInFlightRef.current
        ) {
          return;
        }
        listenerSyncInFlightRef.current = true;
        syncBillingStatus("revenuecat")
          .then((next) => {
            if (active) {
              lastRefreshAtRef.current = Date.now();
              setStatus(next);
              setLoaded(true);
            }
          })
          .catch(() => {
            // Keep existing state; next foreground refresh or manual pull will reconcile.
          })
          .finally(() => {
            listenerSyncInFlightRef.current = false;
          });
      }, CUSTOMER_INFO_SYNC_DEBOUNCE_MS);
    });

    return () => {
      active = false;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      unsubscribe();
    };
  }, [user, iapConfigured]);

  // Throttled foreground refresh so web purchases or cancellations/payment fixes
  // made in iOS/Android system settings reflect automatically on app return.
  useEffect(() => {
    if (USE_PREVIEW_DATA || !hydrated || !user) return;

    let active = true;
    appStateRef.current = AppState.currentState ?? "active";

    const subscription = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;

      const returnedToForeground =
        prevState !== "active" && nextState === "active";
      if (!returnedToForeground || !active) return;

      const now = Date.now();
      if (now - lastRefreshAtRef.current < FOREGROUND_REFRESH_COOLDOWN_MS) {
        return;
      }
      lastRefreshAtRef.current = now;

      fetchBillingStatus()
        .then((next) => {
          if (active) {
            setStatus(next);
            setLoaded(true);
            setError(null);
          }
        })
        .catch(() => {
          // Silent background refresh failure should not disrupt the active screen.
        });
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [hydrated, user]);

  const isPro = Boolean(status?.isPro);
  const isManagedOnWeb = status?.subscription?.managementPlatform === "web";
  const isEarlyAdopter = status?.subscription?.provider === "early_adopter";
  const canUseMobileShare = Boolean(status?.entitlements.mobileShareEnabled);
  const iapAvailable =
    iapConfigured && Boolean(status?.providers.mobileIapEnabled);

  const purchasePro = useCallback(
    async (pkg?: MobileBillingPackage): Promise<PurchaseProOutcome> => {
      if (isManagedOnWeb && isPro) {
        return {
          purchased: false,
          cancelled: false,
          error: "Your Pro plan is already active and managed on the web.",
        };
      }
      if (isPro) {
        return {
          purchased: false,
          cancelled: false,
          error: "Your Pro plan is already active.",
        };
      }

      const adapter = adapterRef.current;
      if (!adapter.isConfigured()) {
        return {
          purchased: false,
          cancelled: false,
          error:
            adapter.getUnavailableReason() ??
            "In-app purchases are not available in this build.",
        };
      }

      purchasingRef.current = true;
      setPurchasing(true);
      setError(null);
      try {
        const result = await adapter.purchasePro(pkg);
        if (result.cancelled) {
          return { purchased: false, cancelled: true };
        }

        // Sync immediately with the backend so PostgreSQL reflects the new
        // RevenueCat entitlement right away without waiting for webhook lag.
        const synced = await syncBillingStatus("revenuecat").catch(() => null);
        if (synced) {
          lastRefreshAtRef.current = Date.now();
          setStatus(synced);
          setLoaded(true);
        } else {
          await refreshBilling();
        }

        return { purchased: result.purchased, cancelled: false };
      } catch (caught) {
        const message =
          caught instanceof Error
            ? caught.message
            : "Could not complete your purchase. Please try again.";
        return { purchased: false, cancelled: false, error: message };
      } finally {
        purchasingRef.current = false;
        setPurchasing(false);
      }
    },
    [isManagedOnWeb, isPro, refreshBilling],
  );

  const restorePurchases =
    useCallback(async (): Promise<RestorePurchasesOutcome> => {
      if (USE_PREVIEW_DATA) {
        return {
          restored: false,
          message: "Restore Purchases is disabled in preview mode.",
        };
      }

      restoringRef.current = true;
      setRestoring(true);
      setError(null);
      const adapter = adapterRef.current;

      try {
        let storeHasEntitlement = false;
        if (adapter.isConfigured()) {
          const restoreResult = await adapter.restorePurchases();
          storeHasEntitlement = restoreResult.hasProEntitlement;
        }

        // Always reconcile with the backend after a restore attempt so
        // server-side entitlements match Apple / Google / RevenueCat state.
        const synced = await syncBillingStatus("revenuecat").catch(() => null);
        if (synced) {
          lastRefreshAtRef.current = Date.now();
          setStatus(synced);
          setLoaded(true);
        }

        const nowPro = Boolean(synced?.isPro || storeHasEntitlement);
        if (nowPro) {
          return {
            restored: true,
            message: "Your Saves Central Pro subscription has been restored.",
          };
        }

        if (!adapter.isConfigured()) {
          return {
            restored: false,
            message:
              adapter.getUnavailableReason() ??
              "No active Pro subscription was found for this account.",
          };
        }

        return {
          restored: false,
          message:
            "No active App Store or Google Play subscription was found for this account.",
        };
      } catch (caught) {
        return {
          restored: false,
          message:
            caught instanceof Error
              ? caught.message
              : "Could not restore purchases right now. Please try again.",
        };
      } finally {
        restoringRef.current = false;
        setRestoring(false);
      }
    }, []);

  const openSubscriptionManagement = useCallback(async () => {
    await adapterRef.current.openSubscriptionManagement();
  }, []);

  const value = useMemo<BillingContextValue>(
    () => ({
      status,
      loaded,
      loading,
      syncing,
      purchasing,
      restoring,
      error,
      packages,
      iapConfigured,
      iapAvailable,
      iapUnavailableReason,
      isPro,
      canUseMobileShare,
      isManagedOnWeb,
      isEarlyAdopter,
      refreshBilling,
      syncBilling,
      purchasePro,
      restorePurchases,
      openSubscriptionManagement,
    }),
    [
      status,
      loaded,
      loading,
      syncing,
      purchasing,
      restoring,
      error,
      packages,
      iapConfigured,
      iapAvailable,
      iapUnavailableReason,
      isPro,
      canUseMobileShare,
      isManagedOnWeb,
      isEarlyAdopter,
      refreshBilling,
      syncBilling,
      purchasePro,
      restorePurchases,
      openSubscriptionManagement,
    ],
  );

  return (
    <BillingContext.Provider value={value}>{children}</BillingContext.Provider>
  );
}

export function useBilling(): BillingContextValue {
  const ctx = useContext(BillingContext);
  if (!ctx) {
    throw new Error("useBilling must be used inside <BillingProvider>");
  }
  return ctx;
}
