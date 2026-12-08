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
    title: "Download a platform export",
    body: "Request your saved posts in JSON format from your platform. Instagram works today, with TikTok and X coming next.",
  },
  {
    number: "2",
    title: "Upload whenever you catch up",
    body: "Import your JSON export whenever you want a fresh snapshot. Links, captions, and collections come in clean without duplicates.",
  },
  {
    number: "3",
    title: "Browse and sort in one place",
    body: "Step through your collections without algorithms or clutter, and move unassigned saves from Other into your own categories.",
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
    detail: "Saved posts, Reels, collections, and Other sorting",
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
  {
    id: "x",
    name: "X",
    detail: "Bookmark JSON importer and reader view",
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
              className="landing-nav-link"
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
                A simple, clutter-free library for viewing your imports from
                across platforms in one place. Drop in a fresh export whenever
                you want to catch up, browse by collection, and sort anything
                left in Other when you’re ready.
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
                  Import an export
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
                Import periodically, browse calmly
              </h2>
              <p className="landing-section-copy">
                No browser extensions or complicated syncing.
                Export on your own schedule and view all your saves in one
                place.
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
                  <h3>One home for periodic imports</h3>
                  <p>
                    Made as a lightweight alternative to juggling saved tabs
                    across apps. Even when you only import once in a while,
                    everything lands in the same calm library.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Your organization survives re-imports</h3>
                  <p>
                    Exported collections keep their original structure, and any
                    unassigned saves you sort out of Other stay right where you
                    put them on future imports.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Local, fast, and free of bloat</h3>
                  <p>
                    Your archive stays on your own machine with no third-party
                    tracking, no noisy recommendations, and nothing getting
                    between you and what you saved.
                  </p>
                </div>
              </div>
            </div>

            <div className="landing-platforms">
              <h2 className="landing-section-title">Platforms</h2>
              <p className="landing-section-copy">
                Each platform gets its own importer and post viewer so every
                format feels natural in one unified library.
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
                      {item.available && (
                        <span className="landing-live-dot" aria-hidden="true" />
                      )}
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
                Open your library to browse what you already have, or drop in a
                fresh JSON export from your platform.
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
                Import an export
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <span translate="no">Saves Central</span>
          <span>A home for what you save.</span>
          <a
            href="https://storyset.com/online"
            target="_blank"
            rel="noreferrer"
            className="text-[9px] text-foreground/15 transition-colors hover:text-foreground/40"
          >
            Online illustrations by Storyset
          </a>
        </div>
      </footer>
    </div>
  );
}
