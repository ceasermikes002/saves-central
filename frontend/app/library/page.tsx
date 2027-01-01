import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LibraryWorkspace } from "../components/library-workspace";
import { buildLoginRedirectPath } from "../lib/auth-redirect";
import { createNoIndexMetadata } from "../lib/seo";
import { getServerSession } from "../lib/server/session";

export const metadata: Metadata = createNoIndexMetadata(
  "Library",
  "Browse, search, and organize your private saved posts and bookmarks.",
);

type LibrarySearchParams = Record<string, string | string[] | undefined>;

function serializeSearchParams(params: LibrarySearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") {
      query.append(key, value);
    } else if (Array.isArray(value)) {
      for (const entry of value) {
        query.append(key, entry);
      }
    }
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

function firstSearchParam(
  value: string | string[] | undefined,
): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? null;
  return null;
}

async function AuthenticatedLibrary({
  searchParams,
}: {
  searchParams: Promise<LibrarySearchParams>;
}) {
  const [session, resolvedParams] = await Promise.all([
    getServerSession(),
    searchParams,
  ]);

  if (session.status === "unauthenticated") {
    const search = serializeSearchParams(resolvedParams);
    redirect(buildLoginRedirectPath("/library", search));
  }

  if (session.status === "unavailable") {
    return (
      <div className="auth-gate">
        <div className="auth-card auth-gate-card">
          <h1 className="auth-title">Couldn’t reach the backend</h1>
          <p className="auth-subtitle">{session.message}</p>
          <Link href="/library" className="landing-btn-primary auth-submit">
            Try again
          </Link>
        </div>
      </div>
    );
  }

  return (
    <LibraryWorkspace
      initialUser={session.user}
      initialViewParam={firstSearchParam(resolvedParams.view)}
      initialPlatformParam={firstSearchParam(resolvedParams.platform)}
      initialAccountIdParam={
        firstSearchParam(resolvedParams.account_id) ??
        firstSearchParam(resolvedParams.accountId)
      }
    />
  );
}

export default function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<LibrarySearchParams>;
}) {
  return (
    <Suspense fallback={<div className="app-shell" aria-busy="true" />}>
      <AuthenticatedLibrary searchParams={searchParams} />
    </Suspense>
  );
}
