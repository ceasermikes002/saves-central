import type {
  ManagementPlatform,
  SubscriptionStatus,
} from "@/types";

/** Formats a price in minor units (e.g. `900`, `"USD"`) into a clean display label (`"$9"`). */
export function formatMonthlyPrice(
  cents: number,
  currency = "USD",
): string {
  const amount = cents / 100;
  const isWhole = Number.isInteger(amount);
  const upperCurrency = currency.trim().toUpperCase() || "USD";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: upperCurrency,
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    const formatted = isWhole ? String(amount) : amount.toFixed(2);
    return upperCurrency === "USD"
      ? `$${formatted}`
      : `${upperCurrency} ${formatted}`;
  }
}

/** Formats an ISO timestamp into a concise editorial date (e.g. `Jan 26, 2027`). */
export function formatBillingDate(isoString: string | null | undefined): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatSubscriptionStatusLabel(
  status: SubscriptionStatus,
  cancelAtPeriodEnd: boolean,
): string {
  if (cancelAtPeriodEnd && (status === "active" || status === "trialing")) {
    return "Cancels at period end";
  }
  switch (status) {
    case "active":
      return "Active";
    case "trialing":
      return "Trial";
    case "past_due":
      return "Past due";
    case "canceled":
      return "Canceled";
    case "expired":
      return "Expired";
  }
}

export function formatManagementPlatformLabel(
  platform: ManagementPlatform,
): string {
  switch (platform) {
    case "web":
      return "Web";
    case "ios":
      return "Apple App Store";
    case "android":
      return "Google Play";
    case "early_adopter":
      return "Early Adopter";
  }
}
