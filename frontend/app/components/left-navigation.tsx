"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { SoundToggle } from "@/components/ui/sound";
import type { PlatformEntry, PlatformId } from "../platforms/platform-registry";

interface LeftNavigationProps {
  platforms: readonly PlatformEntry[];
  selectedPlatform: PlatformId;
  onSelect: (platform: PlatformId) => void;
}

export function LeftNavigation({
  platforms,
  selectedPlatform,
  onSelect,
}: LeftNavigationProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [libraryExpanded, setLibraryExpanded] = useState(true);

  return (
    <aside className={`sidebar${sidebarCollapsed ? " is-collapsed" : ""}`}>
      <div className="sidebar-top">
        <Link
          className="brand"
          href="/"
          aria-label="Saves Central home"
          data-slot="brand-link"
        >
          <span className="brand-mark" aria-hidden="true">
            <Image
              src="/logo/saves-central-logo.png"
              alt=""
              width={64}
              height={64}
              loading="eager"
              fetchPriority="high"
              className="brand-mark-image"
            />
          </span>
          <span className="brand-name" translate="no">
            Saves&nbsp;Central
          </span>
        </Link>
        <div className="sidebar-actions">
          <SoundToggle
            className="sound-toggle"
            title="Toggle interface sounds"
          />
          <button
            type="button"
            data-slot="sidebar-toggle-trigger"
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!sidebarCollapsed}
          >
            <SidebarToggleIcon collapsed={sidebarCollapsed} />
          </button>
        </div>
      </div>
      <button
        type="button"
        data-slot="collapsible-trigger"
        className="sidebar-section-toggle"
        onClick={() => setLibraryExpanded((expanded) => !expanded)}
        aria-label="Toggle your library"
        aria-expanded={libraryExpanded}
        aria-controls="platform-navigation"
      >
        <span className="sidebar-label">Your library</span>
        <CaretIcon expanded={libraryExpanded} />
      </button>
      <div
        className={`platform-navigation-wrap${libraryExpanded ? " is-expanded" : ""}`}
        id="platform-navigation"
        aria-hidden={!libraryExpanded}
        inert={!libraryExpanded}
      >
        <nav className="platform-navigation" aria-label="Social platforms">
          {platforms.map((platform) => (
          <button
            key={platform.id}
            type="button"
            data-slot="platform-link"
            onClick={() => onSelect(platform.id)}
            aria-pressed={selectedPlatform === platform.id}
            aria-label={platform.label}
            className={`platform-link${selectedPlatform === platform.id ? " is-active" : ""}`}
          >
            <PlatformIcon platform={platform.id} />
            <span>{platform.label}</span>
          </button>
          ))}
        </nav>
      </div>
      <div className="sidebar-footer">A home for what you save.</div>
    </aside>
  );
}

function SidebarToggleIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      {collapsed ? <path d="m8 4 6 6-6 6" /> : <path d="m12 4-6 6 6 6" />}
      <path d="M3 3v14" />
    </svg>
  );
}

function CaretIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`caret-icon${expanded ? " is-expanded" : ""}`}
      viewBox="0 0 20 20"
      fill="none"
    >
      <path d="m6 8 4 4 4-4" />
    </svg>
  );
}

function PlatformIcon({ platform }: { platform: PlatformId }) {
  if (platform === "instagram") {
    return (
      <svg className="platform-icon platform-icon-instagram" aria-hidden="true" viewBox="0 0 24 24" fill="none">
        <rect x="3.25" y="3.25" width="17.5" height="17.5" rx="5.25" />
        <circle cx="12" cy="12" r="4.1" />
        <circle className="icon-dot" cx="17.6" cy="6.5" r="1.15" />
      </svg>
    );
  }

  if (platform === "tiktok") {
    return (
      <svg className="platform-icon platform-icon-tiktok" aria-hidden="true" viewBox="0 0 24 24" fill="none">
        <path d="M15.2 3.5c.35 2.22 1.6 3.84 3.8 4.55v3.4a9.5 9.5 0 0 1-3.8-1.28v5.68a5.78 5.78 0 1 1-5.78-5.78c.43 0 .85.05 1.25.14v3.53a2.42 2.42 0 1 0 1.18 2.08V3.5h3.35Z" />
      </svg>
    );
  }

  return (
    <svg className="platform-icon platform-icon-x" aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M18.9 3H21l-6.9 7.9L22.2 21h-6.4l-5-6.5L5.1 21H3l7.4-8.5L2.5 3h6.6l4.5 6L18.9 3Zm-1.1 16.2H19L7 4.7H5.7l12.1 14.5Z" />
    </svg>
  );
}