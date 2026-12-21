"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { BackNavButton } from "./back-nav-button";

interface AuthLayoutProps {
  navActionHref: string;
  navActionLabel: string;
  mediaTitle: string;
  headingId: string;
  children: ReactNode;
}

/**
 * Shared two-column authentication page shell used by login, signup, and email verification.
 */
export function AuthLayout({
  navActionHref,
  navActionLabel,
  mediaTitle,
  headingId,
  children,
}: AuthLayoutProps) {
  return (
    <div className="auth-page">
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <Link
            href="/"
            className="landing-brand"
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

          <nav className="landing-nav-actions" aria-label="Authentication">
            <Link
              href={navActionHref}
              data-slot="button"
              data-variant="ghost"
              className="landing-nav-link"
            >
              {navActionLabel}
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" className="auth-main" tabIndex={-1}>
        <div className="auth-shell">
          <aside className="auth-media" aria-label="Saves Central introduction">
            <div className="auth-media-stage">
              <object
                className="auth-media-illustration"
                data="/sign-up-illustration.svg"
                type="image/svg+xml"
                aria-hidden="true"
                tabIndex={-1}
              />
            </div>
            <div className="auth-media-copy">
              <p className="auth-media-kicker">
                <span>Your saved corner of the internet</span>
              </p>
              <p className="auth-media-title">{mediaTitle}</p>
            </div>
          </aside>

          <section className="auth-card" aria-labelledby={headingId}>
            <BackNavButton
              fallbackHref="/"
              label="Back"
              className="auth-back-button"
            />
            {children}
          </section>
        </div>
      </main>
    </div>
  );
}
