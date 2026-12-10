import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { SoundToggle } from "@/components/ui/sound";
import { LandingSignOutButton } from "./components/landing-sign-out-button";
import { PlatformIcon } from "./components/platforms/platform-icon";
import { getServerSession } from "./lib/server/session";
import type { PlatformId } from "./platforms/platform-registry";

const WORKFLOW_STEPS = [
  {
    number: "1",
    title: "Connect or export your saves",
    body: "Connect X directly with OAuth or drop in your Instagram JSON export. TikTok support is planned next.",
  },
  {
    number: "2",
    title: "Keep your archive fresh",
    body: "X bookmarks auto-sync every 14 days with on-demand manual refreshes, while Instagram JSON snapshots re-import cleanly without duplicates.",
  },
  {
    number: "3",
    title: "Browse and sort in one place",
    body: "Step through posts, Reels, and bookmarks by collection without algorithms or clutter, and organize unassigned saves in Other.",
  },
] as const;

const PLATFORM_STATUS: readonly {
  id: PlatformId;
  name: string;
  detail: string;
  status: string;
  available: boolean;
}[] = [
  {
    id: "instagram",
    name: "Instagram",
    detail: "JSON exports for saved posts, Reels, collections, and Other",
    status: "Available",
    available: true,
  },
  {
    id: "x",
    name: "X",
    detail: "OAuth bookmark sync, 14-day auto-refresh, folders, and reader view",
    status: "Available",
    available: true,
  },
  {
    id: "tiktok",
    name: "TikTok",
    detail: "JSON export importer and dedicated post viewer",
    status: "Planned",
    available: false,
  },
];

async function LandingAuthNavItem() {
  const session = await getServerSession();
  if (session.status === "authenticated") {
    return <LandingSignOutButton />;
  }

  return (
    <Link
      href="/login"
      data-slot="button"
      data-variant="ghost"
      className="landing-nav-link"
    >
      Sign in
    </Link>
  );
}

export default function LandingPage() {
  return (
    <div className="landing-page">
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

          <nav className="landing-nav-actions" aria-label="Primary">
            <SoundToggle
              className="sound-toggle"
              title="Toggle interface sounds"
            />
            <Suspense fallback={null}>
              <LandingAuthNavItem />
            </Suspense>
            <Link
              href="/library?view=import"
              data-slot="button"
              data-variant="ghost"
              className="landing-nav-link landing-nav-import"
            >
              Import
            </Link>
            <Link
              href="/library"
              data-slot="button"
              className="landing-btn-primary landing-btn-sm"
            >
              Open library
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="landing-hero">
          <div className="landing-container landing-hero-grid">
            <div className="landing-hero-copy">
              <h1 className="landing-headline">
                A central hub for everything you save.
              </h1>
              <p className="landing-lead">
                A simple, clutter-free library for everything you save across
                platforms. Sync your X bookmarks automatically, drop in
                Instagram exports whenever you catch up, and browse every
                collection out of the feed.
              </p>

              <div className="landing-hero-actions">
                <Link
                  href="/library"
                  data-slot="button"
                  className="landing-btn-primary"
                >
                  Open your library
                </Link>
                <Link
                  href="/library?view=import"
                  data-slot="button"
                  className="landing-btn-secondary"
                >
                  Import &amp; sync
                </Link>
              </div>
            </div>

            <div className="landing-hero-stage">
              <object
                data="/sc-hero-illustration.svg"
                type="image/svg+xml"
                aria-label="Illustration of someone browsing a saved social media post on their phone"
                tabIndex={-1}
                className="landing-hero-image"
              />
            </div>
          </div>
        </section>

        <section
          className="landing-section"
          aria-labelledby="workflow-heading"
        >
          <div className="landing-container">
            <div className="landing-section-head">
              <h2 id="workflow-heading" className="landing-section-title">
                Sync or import, browse calmly
              </h2>
              <p className="landing-section-copy">
                No browser extensions or fragile scrapers. Connect X for
                scheduled bookmark sync, upload Instagram JSON exports anytime,
                and view all your saves in one place.
              </p>
            </div>

            <ol className="landing-steps">
              {WORKFLOW_STEPS.map((step) => (
                <li key={step.number} className="landing-step">
                  <span className="landing-step-num" aria-hidden="true">
                    {step.number}
                  </span>
                  <h3 className="landing-step-title">{step.title}</h3>
                  <p className="landing-step-body">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id="platforms"
          className="landing-section"
          aria-labelledby="principles-heading"
        >
          <div className="landing-container landing-split">
            <div className="landing-principles">
              <h2 id="principles-heading" className="landing-section-title">
                Built to stay simple
              </h2>
              <div className="landing-principles-list">
                <div className="landing-principle">
                  <h3>Exports and sync, side by side</h3>
                  <p>
                    Connect X once for automatic 14-day bookmark refreshes and
                    on-demand manual syncs, or upload Instagram JSON exports on
                    your own schedule — everything lands in the same calm
                    library.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Your collections stay intact</h3>
                  <p>
                    Instagram collections and X Premium bookmark folders import
                    with their structure preserved, while unassigned saves you
                    sort out of Other stay right where you put them across
                    future syncs and re-imports.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Private, fast, and free of bloat</h3>
                  <p>
                    Your archive is stored in your private library and served
                    directly — no third-party tracking, no noisy
                    recommendations, and nothing getting between you and what
                    you saved.
                  </p>
                </div>
              </div>
            </div>

            <div className="landing-platforms">
              <h2 className="landing-section-title">Platforms</h2>
              <p className="landing-section-copy">
                Each platform gets its own sync or import flow and dedicated
                post viewer so every format feels natural in one unified
                library.
              </p>

              <ul className="landing-platform-list">
                {PLATFORM_STATUS.map((item) => (
                  <li key={item.id} className="landing-platform-row">
                    <span
                      className={`landing-platform-icon${item.available ? " is-live" : ""}`}
                      aria-hidden="true"
                    >
                      <PlatformIcon platform={item.id} />
                    </span>
                    <div className="landing-platform-text">
                      <strong>{item.name}</strong>
                      <span>{item.detail}</span>
                    </div>
                    <span
                      className={`landing-status-pill${item.available ? " is-live" : ""}`}
                    >
                      {item.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="landing-closing">
          <div className="landing-container landing-closing-inner">
            <div className="landing-closing-copy">
              <h2>Your saved posts, out of the feed.</h2>
              <p>
                Open your library to browse what you already have, connect X to
                sync your bookmarks, or upload a fresh Instagram export.
              </p>
            </div>
            <div className="landing-hero-actions">
              <Link
                href="/library"
                data-slot="button"
                className="landing-btn-primary"
              >
                Open your library
              </Link>
              <Link
                href="/library?view=import"
                data-slot="button"
                className="landing-btn-secondary"
              >
                Import &amp; sync
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <div className="landing-footer-main">
            <div className="landing-footer-brand">
              <Link
                href="/"
                className="landing-footer-brand-link"
                aria-label="Saves Central home"
              >
                <span className="brand-mark" aria-hidden="true">
                  <Image
                    src="/logo/saves-central-logo.png"
                    alt=""
                    width={64}
                    height={64}
                    className="brand-mark-image"
                  />
                </span>
                <span translate="no">Saves Central</span>
              </Link>
              <p>A quiet, central home for everything you save.</p>
            </div>

            <nav className="landing-footer-nav" aria-label="Footer">
              <div>
                <span className="landing-footer-heading">Explore</span>
                <Link href="/library">Library</Link>
                <Link href="/library?view=import">Import &amp; sync</Link>
              </div>
              <div>
                <span className="landing-footer-heading">Product</span>
                <a href="#platforms">Platforms</a>
                <a href="#main-content">Back to top</a>
              </div>
            </nav>
          </div>

          <div className="landing-footer-bottom">
            <span>© Saves Central</span>
            <a
              href="https://storyset.com/online"
              target="_blank"
              rel="noreferrer"
            >
              Illustrations by Storyset
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
