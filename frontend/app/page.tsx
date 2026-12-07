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
    <main className="app-shell">
      <LeftNavigation
        platforms={platforms}
        selectedPlatform={selectedPlatform}
        onSelect={setSelectedPlatform}
      />
      <section className="workspace">
        {ActiveLibrary ? <ActiveLibrary /> : null}
      </section>
    </main>
  );
}
