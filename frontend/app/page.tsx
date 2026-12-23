import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SoundToggle } from "@/components/ui/sound";
import { LandingSignOutButton } from "./components/landing-sign-out-button";
import { PlatformIcon } from "./components/platforms/platform-icon";
import { SketchPlatformMark } from "./components/platforms/sketch-platform-mark";
import {
  LANDING_FAQS,
  PUBLIC_GUIDES,
  SITE_DESCRIPTION,
  SITE_TITLE_DEFAULT,
  buildLandingJsonLd,
  serializeJsonLd,
} from "./lib/seo";
import { getServerSession } from "./lib/server/session";
import type { PlatformId } from "./platforms/platform-registry";

export const metadata: Metadata = {
  title: {
    absolute: SITE_TITLE_DEFAULT,
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
};

const WORKFLOW_STEPS = [
  {
    number: "1",
    title: "Connect or export your saves",
    body: "Connect X directly with OAuth, or import your Instagram JSON, YouTube Google Takeout, Pinterest HTML, or TikTok JSON export.",
  },
  {
    number: "2",
    title: "Keep your archive fresh",
    body: "X bookmarks auto-sync every 14 days with on-demand manual refreshes, while Instagram, YouTube, Pinterest, and TikTok exports can be re-imported without duplicates.",
  },
  {
    number: "3",
    title: "Browse and sort in one place",
    body: "Step through posts, Reels, bookmarks, videos, and pins without algorithms or clutter, and search across everything with keyword or AI search.",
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
    id: "youtube",
    name: "YouTube",
    detail: "Google Takeout playlist CSVs (Watch Later & playlists) with embeds",
    status: "Available",
    available: true,
  },
  {
    id: "pinterest",
    name: "Pinterest",
    detail: "Privacy archive pins HTML with boards, Story slides, and direct images",
    status: "Available",
    available: true,
  },
  {
    id: "tiktok",
    name: "TikTok",
    detail: "Favorite Videos JSON export with collection names ready to organize",
    status: "Available",
    available: true,
  },
];

function SignedOutNavActions() {
  return (
    <>
      <Link
        href="/guides"
        data-slot="button"
        data-variant="ghost"
        className="landing-nav-link landing-nav-import"
      >
        Guides
      </Link>
      <Link
        href="/login"
        data-slot="button"
        data-variant="ghost"
        className="landing-nav-link"
      >
        Sign in
      </Link>
      <Link
        href="/signup"
        data-slot="button"
        className="landing-btn-primary landing-btn-sm"
      >
        Get started
      </Link>
    </>
  );
}

async function LandingAuthNavActions() {
  const session = await getServerSession();
  if (session.status === "authenticated") {
    return (
      <>
        <Link
          href="/guides"
          data-slot="button"
          data-variant="ghost"
          className="landing-nav-link landing-nav-import"
        >
          Guides
        </Link>
        <Link
          href="/library?view=import"
          data-slot="button"
          data-variant="ghost"
          className="landing-nav-link landing-nav-import"
        >
          Import
        </Link>
        <LandingSignOutButton />
        <Link
          href="/library"
          data-slot="button"
          className="landing-btn-primary landing-btn-sm"
        >
          Open library
        </Link>
      </>
    );
  }

  return <SignedOutNavActions />;
}

function SignedOutPrimaryCtas() {
  return (
    <div className="landing-hero-actions">
      <Link href="/signup" data-slot="button" className="landing-btn-primary">
        Get started
      </Link>
      <Link href="/login" data-slot="button" className="landing-btn-secondary">
        Sign in
      </Link>
    </div>
  );
}

async function LandingPrimaryCtas() {
  const session = await getServerSession();
  if (session.status === "authenticated") {
    return (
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
    );
  }

  return <SignedOutPrimaryCtas />;
}

export default function LandingPage() {
  const structuredData = serializeJsonLd(buildLandingJsonLd());

  return (
    <div className="landing-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: structuredData }}
      />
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
            <Suspense fallback={<SignedOutNavActions />}>
              <LandingAuthNavActions />
            </Suspense>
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
                platforms. Sync your <SketchPlatformMark platform="x" />{" "}
                bookmarks automatically, drop in{" "}
                <SketchPlatformMark platform="instagram" /> exports,{" "}
                <SketchPlatformMark platform="youtube" /> playlists, and{" "}
                <SketchPlatformMark platform="pinterest" /> pins, plus{" "}
                <SketchPlatformMark platform="tiktok" /> favorites whenever you
                catch up, and browse every collection out of the feed.
              </p>

              <Suspense fallback={<SignedOutPrimaryCtas />}>
                <LandingPrimaryCtas />
              </Suspense>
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
                No browser extensions or fragile scrapers. Connect{" "}
                <SketchPlatformMark platform="x" /> for scheduled bookmark sync,
                upload <SketchPlatformMark platform="instagram" /> JSON exports,{" "}
                <SketchPlatformMark platform="youtube" /> Takeout playlists, or{" "}
                <SketchPlatformMark platform="pinterest" /> pins, or{" "}
                <SketchPlatformMark platform="tiktok" /> favorites anytime, and
                search all your saves in one place.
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
                    on-demand manual syncs, or upload Instagram JSON exports,
                    YouTube Takeout playlist CSVs, Pinterest pins HTML, and
                    TikTok Favorite Videos JSON on your own schedule —
                    everything lands in the same calm library.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Your collections stay intact</h3>
                  <p>
                    Instagram collections, YouTube playlists, Pinterest boards,
                    and X Premium bookmark folders import with their structure
                    preserved. TikTok collection names import too, while its
                    favorites start in Other because TikTok doesn&apos;t include
                    collection assignments in the export.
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

        <section
          id="faq"
          className="landing-section"
          aria-labelledby="faq-heading"
        >
          <div className="landing-container landing-faq-layout">
            <div className="landing-faq-intro">
              <h2 id="faq-heading" className="landing-section-title">
                Frequently asked questions
              </h2>
              <p className="landing-section-copy">
                Direct answers on Instagram and TikTok JSON exports, YouTube
                Takeout playlists, Pinterest pins archives, X OAuth bookmark
                sync, keyword and AI search, and account privacy.
              </p>
              <Link href="/guides" className="landing-faq-guides-link">
                Read setup guides
              </Link>
            </div>

            <div className="landing-faq-list">
              {LANDING_FAQS.map((faq, index) => (
                <details
                  key={faq.question}
                  className="landing-faq-item"
                  open={index === 0}
                >
                  <summary className="landing-faq-question">
                    {faq.question}
                  </summary>
                  <p className="landing-faq-answer">{faq.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-closing">
          <div className="landing-container landing-closing-inner">
            <div className="landing-closing-copy">
              <h2>Your saved posts, out of the feed.</h2>
              <p>
                Create a free account to sync your{" "}
                <SketchPlatformMark platform="x" /> bookmarks or drop in your{" "}
                <SketchPlatformMark platform="instagram" />,{" "}
                <SketchPlatformMark platform="youtube" />, and{" "}
                <SketchPlatformMark platform="pinterest" />, or{" "}
                <SketchPlatformMark platform="tiktok" /> favorites in minutes.
              </p>
            </div>
            <Suspense fallback={<SignedOutPrimaryCtas />}>
              <LandingPrimaryCtas />
            </Suspense>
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
                <a href="#platforms">Platforms</a>
                <a href="#faq">FAQ</a>
                <Link href="/privacy-policy">Privacy Policy</Link>
              </div>
              <div>
                <span className="landing-footer-heading">Guides</span>
                <Link href="/guides">All guides</Link>
                {PUBLIC_GUIDES.map((guide) => (
                  <Link key={guide.slug} href={`/guides/${guide.slug}`}>
                    {guide.shortTitle}
                  </Link>
                ))}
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
