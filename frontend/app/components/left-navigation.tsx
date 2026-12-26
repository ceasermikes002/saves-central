"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { SoundToggle } from "@/components/ui/sound";
import { useBillingStatus } from "../hooks/use-billing-status";
import type { AuthUser } from "../lib/auth-api";
import type { PlatformEntry, PlatformId } from "../platforms/platform-registry";
import { PlatformIcon } from "./platforms/platform-icon";
import { ProAvatarPip, ProBadge } from "./pro-badge";
import { UserAvatar } from "./user-avatar";

export type WorkspaceView = "all" | PlatformId | "import" | "settings";

const subscribeToHydration = () => () => {};
const getHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

interface LeftNavigationProps {
  platforms: readonly PlatformEntry[];
  selectedView: WorkspaceView;
  onSelect: (view: WorkspaceView) => void;
  user?: AuthUser | null;
  signingOut?: boolean;
  onSignOut?: () => void;
}

export function LeftNavigation({
  platforms,
  selectedView,
  onSelect,
  user,
  signingOut = false,
  onSignOut,
}: LeftNavigationProps) {
  const hasHydrated = useSyncExternalStore(
    subscribeToHydration,
    getHydrationSnapshot,
    getServerHydrationSnapshot,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [libraryExpanded, setLibraryExpanded] = useState(true);
  const navRailRef = useRef<HTMLDivElement | null>(null);
  const { isPro, isEarlyAdopter } = useBillingStatus(user?.id);

  // Keep the active view pill scrolled into view on narrow touch viewports.
  useEffect(() => {
    if (!hasHydrated) return;
    const activeButton = navRailRef.current?.querySelector<HTMLElement>(
      ".platform-link.is-active",
    );
    activeButton?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
  }, [hasHydrated, selectedView]);

  if (!hasHydrated) {
    return <aside className="sidebar" aria-hidden="true" />;
  }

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
          {user ? (
            <>
              <button
                type="button"
                onClick={() => onSelect("settings")}
                className={`sidebar-mobile-account${isPro ? " is-pro" : ""}`}
                aria-label={`${user.name?.trim() || user.email}${isPro ? " (Pro)" : ""} — Open profile settings`}
                title={isPro ? "Pro member — Profile & settings" : "Profile & settings"}
              >
                <span className="sidebar-mobile-avatar-wrap">
                  <UserAvatar
                    user={user}
                    size={26}
                    motion="hover"
                    interactive={false}
                  />
                  {isPro ? (
                    <ProAvatarPip
                      earlyAdopter={isEarlyAdopter}
                      className="sidebar-mobile-pro-pip"
                    />
                  ) : null}
                </span>
              </button>
              {onSignOut ? (
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={signingOut}
                  className="sidebar-mobile-signout"
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <SignOutIcon />
                </button>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            data-slot="sidebar-toggle-trigger"
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            aria-label={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!sidebarCollapsed}
          >
            <SidebarToggleIcon collapsed={sidebarCollapsed} />
          </button>
        </div>
      </div>
      <div className="sidebar-nav-rail" ref={navRailRef}>
        <button
          type="button"
          data-slot="collapsible-trigger"
          className="sidebar-section-toggle"
          onClick={() => setLibraryExpanded((expanded) => !expanded)}
          aria-label="Toggle your library"
          aria-expanded={libraryExpanded}
          aria-controls="platform-navigation"
        >
          <span className="sidebar-section-label">
            <LibraryIcon />
            <span className="sidebar-label">Your library</span>
          </span>
          <CaretIcon expanded={libraryExpanded} />
        </button>
        <div
          className={`platform-navigation-wrap${libraryExpanded ? " is-expanded" : ""}`}
          id="platform-navigation"
          aria-hidden={!libraryExpanded}
          inert={!libraryExpanded}
        >
          <nav className="platform-navigation" aria-label="Social platforms">
            <button
              type="button"
              data-slot="platform-link"
              onClick={() => onSelect("all")}
              aria-pressed={selectedView === "all"}
              aria-label="All saves"
              title={sidebarCollapsed ? "All saves" : undefined}
              className={`platform-link${selectedView === "all" ? " is-active" : ""}`}
            >
              <AllSavesIcon />
              <span>All saves</span>
            </button>
            {platforms.map((platform) => (
              <button
                key={platform.id}
                type="button"
                data-slot="platform-link"
                onClick={() => onSelect(platform.id)}
                aria-pressed={selectedView === platform.id}
                aria-label={platform.label}
                title={sidebarCollapsed ? platform.label : undefined}
                className={`platform-link${selectedView === platform.id ? " is-active" : ""}`}
              >
                <PlatformIcon platform={platform.id} />
                <span>{platform.label}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-divider" aria-hidden="true" />
        <nav className="sidebar-utility-nav" aria-label="Workspace utilities">
          <button
            type="button"
            data-slot="import-link"
            onClick={() => onSelect("import")}
            aria-pressed={selectedView === "import"}
            aria-label="Import saves"
            title={sidebarCollapsed ? "Import" : undefined}
            className={`platform-link sidebar-import-link${selectedView === "import" ? " is-active" : ""}`}
          >
            <ImportIcon />
            <span>Import</span>
          </button>
          <Link
            href="/guides"
            data-slot="guides-link"
            aria-label="Export & setup guides"
            title={sidebarCollapsed ? "Guides" : undefined}
            className="platform-link"
          >
            <GuidesIcon />
            <span>Guides</span>
          </Link>
          <button
            type="button"
            data-slot="settings-link"
            onClick={() => onSelect("settings")}
            aria-pressed={selectedView === "settings"}
            aria-label="Settings"
            title={sidebarCollapsed ? "Settings" : undefined}
            className={`platform-link${selectedView === "settings" ? " is-active" : ""}`}
          >
            <SettingsIcon />
            <span>Settings</span>
          </button>
        </nav>
      </div>
      <div className="sidebar-footer">
        {user ? (
          <div className="sidebar-account">
            <button
              type="button"
              onClick={() => onSelect("settings")}
              className="sidebar-account-meta sidebar-account-trigger"
              aria-label={`${user.name?.trim() || user.email}${isPro ? " (Pro)" : ""} — Open profile settings`}
              title={`${user.email}${isPro ? " · Pro" : ""} — Open profile settings`}
            >
              <span
                className={`sidebar-account-avatar${isPro ? " is-pro" : ""}`}
                aria-hidden="true"
              >
                <UserAvatar
                  user={user}
                  size={32}
                  motion="hover"
                  interactive={false}
                />
                {isPro ? (
                  <ProAvatarPip
                    earlyAdopter={isEarlyAdopter}
                    className="sidebar-collapsed-pro-pip"
                  />
                ) : null}
              </span>
              <span className="sidebar-account-copy">
                <span className="sidebar-account-name-row">
                  <span className="sidebar-account-name">
                    {user.name?.trim() || user.email}
                  </span>
                  {isPro ? (
                    <ProBadge size="sm" earlyAdopter={isEarlyAdopter} />
                  ) : null}
                </span>
                {user.name?.trim() ? (
                  <span className="sidebar-account-email">{user.email}</span>
                ) : null}
              </span>
            </button>
            {onSignOut ? (
              <button
                type="button"
                onClick={onSignOut}
                disabled={signingOut}
                aria-label="Sign out"
                title={sidebarCollapsed ? "Sign out" : undefined}
                className="sidebar-signout-button"
              >
                <SignOutIcon />
                <span>{signingOut ? "Signing out…" : "Sign out"}</span>
              </button>
            ) : null}
          </div>
        ) : (
          "A home for what you save."
        )}
      </div>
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

function LibraryIcon() {
  return (
    <svg
      aria-hidden="true"
      className="library-icon"
      viewBox="0 0 20 20"
      fill="none"
    >
      <path d="M3.5 5.25A2.25 2.25 0 0 1 5.75 3h10.5v14H5.75a2.25 2.25 0 0 1 0-4.5h10.5" />
      <path d="M16.25 12.5H5.75A2.25 2.25 0 0 1 3.5 10.25V5.25" />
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

function AllSavesIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.75" />
    </svg>
  );
}

function ImportIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M12 4v10" />
      <path d="m8.25 7.75 3.75-3.75 3.75 3.75" />
      <path d="M4.5 14.5v2.75A2.75 2.75 0 0 0 7.25 20h9.5a2.75 2.75 0 0 0 2.75-2.75V14.5" />
    </svg>
  );
}

function GuidesIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16H7a2.5 2.5 0 0 0-2.5 2.5V5.5Z" />
      <path d="M4.5 19a2.5 2.5 0 0 1 2.5-2.5h12.5" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function SignOutIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <path d="M10 17l5-5-5-5" />
      <path d="M15 12H3" />
    </svg>
  );
}