"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { clearBillingStatusCache } from "../hooks/use-billing-status";
import { logoutSession, type AuthUser } from "../lib/auth-api";
import { platforms } from "../platforms/platform-registry";
import { LeftNavigation, type WorkspaceView } from "./left-navigation";
import { ScrollableStage } from "./scrollable-stage";

interface SettingsUserContextValue {
  user: AuthUser;
  setUser: (next: AuthUser) => void;
}

const SettingsUserContext = createContext<SettingsUserContextValue | null>(null);

export function useSettingsUser(): SettingsUserContextValue {
  const ctx = useContext(SettingsUserContext);
  if (!ctx) {
    throw new Error("useSettingsUser must be used within SettingsShell.");
  }
  return ctx;
}

interface SettingsTab {
  href: string;
  label: string;
  heading: string;
}

const SETTINGS_TABS: readonly SettingsTab[] = [
  { href: "/settings/profile", label: "Profile", heading: "Profile & account" },
  { href: "/settings/billing", label: "Billing", heading: "Billing & plan" },
  {
    href: "/settings/instagram",
    label: "Instagram",
    heading: "Instagram collections",
  },
  { href: "/settings/x", label: "X", heading: "X collections" },
  {
    href: "/settings/youtube",
    label: "YouTube",
    heading: "YouTube playlists",
  },
  {
    href: "/settings/pinterest",
    label: "Pinterest",
    heading: "Pinterest boards",
  },
  {
    href: "/settings/tiktok",
    label: "TikTok",
    heading: "TikTok collections",
  },
] as const;

interface SettingsShellProps {
  initialUser: AuthUser;
  children: ReactNode;
}

export function SettingsShell({ initialUser, children }: SettingsShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser>(initialUser);
  const [signingOut, setSigningOut] = useState(false);

  const activeTab =
    SETTINGS_TABS.find((tab) => pathname.startsWith(tab.href)) ??
    SETTINGS_TABS[0];

  const handleSelectView = (view: WorkspaceView) => {
    if (view === "settings") {
      if (pathname !== "/settings/profile") {
        router.push("/settings/profile");
      }
      return;
    }
    if (view === "import") {
      router.push("/library?view=import");
      return;
    }
    router.push(`/library?view=${encodeURIComponent(view)}`);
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

  return (
    <SettingsUserContext.Provider value={{ user, setUser }}>
      <div className="app-shell">
        <LeftNavigation
          platforms={platforms}
          selectedView="settings"
          onSelect={handleSelectView}
          user={user}
          signingOut={signingOut}
          onSignOut={handleSignOut}
        />
        <main id="main-content" className="workspace" tabIndex={-1}>
          <div className="library">
            <header className="library-header">
              <div className="library-heading">
                <p className="section-label">Settings</p>
                <h1>{activeTab.heading}</h1>
              </div>

              <nav
                className="settings-tabs"
                aria-label="Settings sections"
              >
                {SETTINGS_TABS.map((tab) => {
                  const isActive = pathname.startsWith(tab.href);
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      aria-current={isActive ? "page" : undefined}
                      className={`collection-link${isActive ? " is-active" : ""}`}
                    >
                      <span>{tab.label}</span>
                    </Link>
                  );
                })}
              </nav>
            </header>

            <ScrollableStage
              className="viewer-stage settings-stage"
              resetKey={pathname}
              hintLabel="Scroll down for more settings"
            >
              {children}
            </ScrollableStage>
          </div>
        </main>
      </div>
    </SettingsUserContext.Provider>
  );
}
