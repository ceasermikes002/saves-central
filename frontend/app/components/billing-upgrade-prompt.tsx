"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getBillingStatus } from "../lib/billing-api";
import { ApiRequestError } from "../lib/saved-library-api";

export interface AiSearchQuotaState {
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string | null;
  isPro: boolean | null;
}

export interface AiSearchErrorState {
  message: string;
  isLimitReached: boolean;
  isUpgradeEligible: boolean;
}

/**
 * Classifies an AI search failure so the UI can distinguish billing quota caps
 * (`402` on Free, `429` on Pro) from transient search errors.
 */
export function classifyAiSearchError(
  caught: unknown,
  fallback = "Could not complete AI search.",
): AiSearchErrorState {
  if (caught instanceof ApiRequestError) {
    const isLimitCode = caught.code === "ai_search_limit_reached";
    const isFreeCap = caught.status === 402;
    const isProCap = isLimitCode && caught.status === 429;
    if (isLimitCode || isFreeCap) {
      return {
        message: caught.message,
        isLimitReached: true,
        isUpgradeEligible: isFreeCap || !isProCap,
      };
    }
    return {
      message: caught.message,
      isLimitReached: false,
      isUpgradeEligible: false,
    };
  }
  return {
    message: caught instanceof Error ? caught.message : fallback,
    isLimitReached: false,
    isUpgradeEligible: false,
  };
}

/**
 * Lazily loads the user's monthly AI search quota when AI search mode is active,
 * and allows updating the counters immediately from AI search responses without
 * making redundant status requests.
 */
export function useAiSearchQuota(active: boolean) {
  const [quota, setQuota] = useState<AiSearchQuotaState | null>(null);
  const fetchedRef = useRef(false);

  useEffect(() => {
    if (!active || fetchedRef.current) return;
    fetchedRef.current = true;
    let completed = false;

    const controller = new AbortController();
    getBillingStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        completed = true;
        setQuota({
          used: status.entitlements.ai_search_used,
          limit: status.entitlements.ai_search_limit,
          remaining: status.entitlements.ai_search_remaining,
          resetsAt: status.entitlements.ai_search_resets_at || null,
          isPro: status.is_pro,
        });
      })
      .catch(() => {
        // Quota badge is a non-blocking hint; ignore failures so search remains usable.
        fetchedRef.current = false;
      });

    return () => {
      // Reset synchronously on unmount/Strict Mode double-mount so mount #2 is not blocked
      // while the aborted mount #1 promise is still settling in the microtask queue.
      if (!completed) {
        fetchedRef.current = false;
      }
      controller.abort();
    };
  }, [active]);

  const applySearchUsage = useCallback(
    (usage: {
      aiSearchUsed: number | null;
      aiSearchLimit: number | null;
      aiSearchRemaining: number | null;
    }) => {
      if (
        usage.aiSearchRemaining === null &&
        usage.aiSearchLimit === null &&
        usage.aiSearchUsed === null
      ) {
        return;
      }
      setQuota((current) => {
        const limit = usage.aiSearchLimit ?? current?.limit ?? 0;
        const used =
          usage.aiSearchUsed ??
          (usage.aiSearchRemaining !== null
            ? Math.max(0, limit - usage.aiSearchRemaining)
            : (current?.used ?? 0));
        const remaining =
          usage.aiSearchRemaining ?? Math.max(0, limit - used);
        return {
          used,
          limit,
          remaining,
          resetsAt: current?.resetsAt ?? null,
          isPro: current?.isPro ?? null,
        };
      });
    },
    [],
  );

  const markExhausted = useCallback(() => {
    setQuota((current) =>
      current
        ? { ...current, used: current.limit, remaining: 0 }
        : current,
    );
  }, []);

  return { quota, applySearchUsage, markExhausted };
}

/** Subtle inline indicator showing remaining monthly AI searches. */
export function AiSearchQuotaPill({ quota }: { quota: AiSearchQuotaState | null }) {
  if (!quota || quota.limit <= 0) return null;

  const isLow = quota.remaining <= 2;
  const isExhausted = quota.remaining === 0;

  return (
    <span
      className={`ai-quota-pill${isExhausted ? " is-exhausted" : isLow ? " is-low" : ""}`}
      title={`${quota.used} of ${quota.limit} monthly AI searches used`}
    >
      {isExhausted ? (
        <>
          <span>0/{quota.limit} AI searches left</span>
          <Link href="/settings/billing" className="ai-quota-pill-link">
            {quota.isPro ? "View billing" : "Upgrade"}
          </Link>
        </>
      ) : (
        <span>
          {quota.remaining}/{quota.limit} AI{" "}
          {quota.remaining === 1 ? "search" : "searches"} left
        </span>
      )}
    </span>
  );
}

/** Inline upgrade or quota-cap banner shown inside the AI search panel. */
export function AiSearchLimitBanner({
  error,
}: {
  error: AiSearchErrorState;
}) {
  return (
    <div className="ai-upgrade-banner" role="alert">
      <div className="ai-upgrade-banner-copy">
        <strong>
          {error.isUpgradeEligible
            ? "Monthly AI search limit reached"
            : "Monthly Pro AI search limit reached"}
        </strong>
        <p>{error.message}</p>
      </div>
      <Link
        href="/settings/billing"
        className="landing-btn-primary landing-btn-sm ai-upgrade-banner-cta"
      >
        {error.isUpgradeEligible
          ? "Upgrade to Pro (200/mo)"
          : "View billing & reset date"}
      </Link>
    </div>
  );
}
