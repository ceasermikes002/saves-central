"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AllSavesLibrary } from "./all-saves-library";
import { ImportWorkspace } from "./import-workspace";
import { LeftNavigation, type WorkspaceView } from "./left-navigation";
import { clearBillingStatusCache } from "../hooks/use-billing-status";
import { logoutSession, type AuthUser } from "../lib/auth-api";
import { platforms, type PlatformId } from "../platforms/platform-registry";

function parseWorkspaceLocation(
  viewParam: string | null,
  platformParam: string | null,
  fallback: PlatformId = "instagram",
): { view: WorkspaceView; platform: PlatformId } {
  const validPlatform = platforms.find(
    (entry) => entry.id === platformParam,
  )?.id;
  const resolvedPlatform: PlatformId = validPlatform ?? fallback;

  if (viewParam === "import") {
    return { view: "import", platform: resolvedPlatform };
  }
  if (viewParam === "all") {
    return { view: "all", platform: resolvedPlatform };
  }
  const viewAsPlatform = platforms.find(
    (entry) => entry.id === viewParam,
  )?.id;
  if (viewAsPlatform) {
    return { view: viewAsPlatform, platform: viewAsPlatform };
  }
  return { view: "all", platform: resolvedPlatform };
}

interface LibraryWorkspaceProps {
  initialUser: AuthUser;
  initialViewParam?: string | null;
  initialPlatformParam?: string | null;
  initialAccountIdParam?: string | null;
}

export function LibraryWorkspace({
  initialUser,
  initialViewParam = null,
  initialPlatformParam = null,
  initialAccountIdParam = null,
}: LibraryWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Derive the active view directly from the live URL search params so client navigations
  // between `/library` and `/library?view=import`, back/forward, and sidebar switches never
  // get stuck on stale React state.
  const initialServerSelection = parseWorkspaceLocation(
    initialViewParam,
    initialPlatformParam,
  );
  const [lastPlatform, setLastPlatform] = useState<PlatformId>(
    initialServerSelection.platform,
  );
  const [signingOut, setSigningOut] = useState(false);

  const currentSelection = parseWorkspaceLocation(
    searchParams.get("view"),
    searchParams.get("platform"),
    lastPlatform,
  );
  const selectedView = currentSelection.view;
  const effectivePlatform = currentSelection.platform;

  const currentAccountIdParam =
    searchParams.get("account_id") ??
    searchParams.get("accountId") ??
    initialAccountIdParam;

  const handleSelectView = (
    view: WorkspaceView,
    targetPlatform?: PlatformId,
    targetAccountId?: string | null,
  ) => {
    if (view === "settings") {
      router.push("/settings/profile");
      return;
    }

    const nextPlatform =
      view === "import"
        ? (targetPlatform ?? effectivePlatform)
        : view === "all"
          ? effectivePlatform
          : view;
    if (view !== "import" && view !== "all") {
      setLastPlatform(view);
    } else if (view === "import" && targetPlatform) {
      setLastPlatform(targetPlatform);
    }

    const currentQuery = searchParams.toString();
    const params = new URLSearchParams(currentQuery);
    params.set("view", view);
    if (view === "import") {
      params.set("platform", nextPlatform);
    } else {
      params.delete("platform");
    }
    params.delete("accountId");
    if (targetAccountId) {
      params.set("account_id", targetAccountId);
    } else if (
      // Keep `account_id` only when navigating between Library and Import for the same platform.
      !(
        targetAccountId === undefined &&
        view !== "all" &&
        nextPlatform === effectivePlatform &&
        currentAccountIdParam
      )
    ) {
      params.delete("account_id");
    }
    // Clear one-shot X OAuth redirect flags once the user leaves the landing view.
    params.delete("x_error");
    params.delete("x_connected");

    const nextQuery = params.toString();
    if (nextQuery !== currentQuery && typeof window !== "undefined") {
      // Use replaceState instead of router.replace so sidebar tab switches stay
      // client-side and do not re-run the server session check in /library/page.tsx.
      // Next.js patches history.replaceState to keep `useSearchParams()` in sync.
      const nextUrl = nextQuery ? `${pathname}?${nextQuery}` : pathname;
      window.history.replaceState(null, "", nextUrl);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logoutSession();
      clearBillingStatusCache();
      router.replace("/login");
      router.refresh();
    } catch {
      setSigningOut(false);
    }
  };

  const activePlatform =
    selectedView === "import" || selectedView === "all"
      ? undefined
      : platforms.find((platform) => platform.id === selectedView);
  const ActiveLibrary = activePlatform?.Library;

  return (
    <div className="app-shell">
      <LeftNavigation
        platforms={platforms}
        selectedView={selectedView}
        onSelect={handleSelectView}
        user={initialUser}
        signingOut={signingOut}
        onSignOut={handleSignOut}
      />
      <main id="main-content" className="workspace" tabIndex={-1}>
        {selectedView === "import" ? (
          <ImportWorkspace
            selectedPlatform={effectivePlatform}
            onSelectPlatform={(platformId) =>
              handleSelectView("import", platformId, null)
            }
            onOpenLibrary={(platformId, accountId) =>
              handleSelectView(platformId, undefined, accountId ?? null)
            }
          />
        ) : selectedView === "all" ? (
          <AllSavesLibrary
            onOpenImport={(platformId, accountId) =>
              handleSelectView("import", platformId, accountId ?? null)
            }
            onOpenPlatform={(platformId, accountId) =>
              handleSelectView(platformId, undefined, accountId ?? null)
            }
          />
        ) : ActiveLibrary ? (
          <ActiveLibrary />
        ) : null}
      </main>
    </div>
  );
}
