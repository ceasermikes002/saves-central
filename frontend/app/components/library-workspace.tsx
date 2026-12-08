"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ImportWorkspace } from "./import-workspace";
import { LeftNavigation, type WorkspaceView } from "./left-navigation";
import { logoutSession, type AuthUser } from "../lib/auth-api";
import { platforms, type PlatformId } from "../platforms/platform-registry";

function parseInitialView(
  viewParam: string | null,
  platformParam: string | null,
): { view: WorkspaceView; platform: PlatformId } {
  const validPlatform = platforms.find(
    (entry) => entry.id === platformParam,
  )?.id;
  const fallbackPlatform: PlatformId = validPlatform ?? "instagram";

  if (viewParam === "import") {
    return { view: "import", platform: fallbackPlatform };
  }
  const viewAsPlatform = platforms.find(
    (entry) => entry.id === viewParam,
  )?.id;
  if (viewAsPlatform) {
    return { view: viewAsPlatform, platform: viewAsPlatform };
  }
  return { view: fallbackPlatform, platform: fallbackPlatform };
}

interface LibraryWorkspaceProps {
  initialUser: AuthUser;
}

export function LibraryWorkspace({ initialUser }: LibraryWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initial = parseInitialView(
    searchParams.get("view"),
    searchParams.get("platform"),
  );

  const [selectedView, setSelectedView] = useState<WorkspaceView>(initial.view);
  const [lastPlatform, setLastPlatform] = useState<PlatformId>(initial.platform);
  const [signingOut, setSigningOut] = useState(false);

  const handleSelectView = (view: WorkspaceView) => {
    setSelectedView(view);
    if (view !== "import") {
      setLastPlatform(view);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logoutSession();
      router.replace("/login");
      router.refresh();
    } catch {
      setSigningOut(false);
    }
  };

  const activePlatform =
    selectedView === "import"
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
            initialPlatform={lastPlatform}
            onOpenLibrary={handleSelectView}
          />
        ) : ActiveLibrary ? (
          <ActiveLibrary />
        ) : null}
      </main>
    </div>
  );
}
