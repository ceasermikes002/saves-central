"use client";

import { useState } from "react";
import { LeftNavigation } from "./components/left-navigation";
import { platforms, type PlatformId } from "./platforms/platform-registry";

export default function Home() {
  const [selectedPlatform, setSelectedPlatform] =
    useState<PlatformId>("instagram");
  const activePlatform = platforms.find(
    (platform) => platform.id === selectedPlatform,
  );
  const ActiveLibrary = activePlatform?.Library;

  return (
    <div className="app-shell">
      <LeftNavigation
        platforms={platforms}
        selectedPlatform={selectedPlatform}
        onSelect={setSelectedPlatform}
      />
      <main id="main-content" className="workspace" tabIndex={-1}>
        {ActiveLibrary ? <ActiveLibrary /> : null}
      </main>
    </div>
  );
}
