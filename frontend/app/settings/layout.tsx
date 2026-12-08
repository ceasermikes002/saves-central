import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SettingsShell } from "../components/settings-shell";
import { buildLoginRedirectPath } from "../lib/auth-redirect";
import { getServerSession } from "../lib/server/session";

async function AuthenticatedSettings({ children }: { children: ReactNode }) {
  const session = await getServerSession();

  if (session.status === "unauthenticated") {
    redirect(buildLoginRedirectPath("/settings/profile", ""));
  }

  if (session.status === "unavailable") {
    return (
      <div className="auth-gate">
        <div className="auth-card auth-gate-card">
          <h1 className="auth-title">Couldn’t reach the backend</h1>
          <p className="auth-subtitle">{session.message}</p>
          <Link
            href="/settings/profile"
            className="landing-btn-primary auth-submit"
          >
            Try again
          </Link>
        </div>
      </div>
    );
  }

  return <SettingsShell initialUser={session.user}>{children}</SettingsShell>;
}

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="app-shell" aria-busy="true" />}>
      <AuthenticatedSettings>{children}</AuthenticatedSettings>
    </Suspense>
  );
}
