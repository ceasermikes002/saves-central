"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { clearBillingStatusCache } from "../hooks/use-billing-status";
import { logoutSession } from "../lib/auth-api";

export function LandingSignOutButton() {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logoutSession();
      clearBillingStatusCache();
      router.refresh();
    } catch {
      setSigningOut(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleSignOut()}
      disabled={signingOut}
      data-slot="button"
      data-variant="ghost"
      className="landing-nav-link"
    >
      {signingOut ? "Signing out…" : "Sign out"}
    </button>
  );
}
