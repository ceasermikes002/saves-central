import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SoundToggle } from "@/components/ui/sound";
import { LandingSignOutButton } from "./components/landing-sign-out-button";
import { PlatformIcon } from "./components/platforms/platform-icon";
import { SketchPlatformMark } from "./components/platforms/sketch-platform-mark";
import { ProBadge } from "./components/pro-badge";
import {
  LANDING_FAQS,
  PUBLIC_GUIDES,
  SITE_DESCRIPTION,
  SITE_TITLE_DEFAULT,
  buildLandingJsonLd,
  serializeJsonLd,
} from "./lib/seo";
import { ORGANIZE_PAGES } from "./lib/seo-landing-pages";
import { COMPARISON_PAGES } from "./lib/seo-comparisons";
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
    body: "Connect X with OAuth or paste any public or unlisted YouTube playlist URL to auto-sync, or import your Instagram JSON, YouTube Takeout, Pinterest HTML, or TikTok JSON export.",
  },
  {
    number: "2",
    title: "Keep your archive fresh",
    body: "YouTube playlists auto-sync every 7 days and X bookmarks every 14 days with on-demand refreshes, while Instagram, Pinterest, TikTok, and Watch Later exports re-import cleanly without duplicates.",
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
    detail: "Public & unlisted playlist auto-sync with embeds (plus Takeout CSV)",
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

const FREE_PLAN_FEATURES = [
  "Unlimited archive imports (Instagram, Pinterest, TikTok, YouTube CSV)",
  "Auto-sync X bookmarks (14-day) & unlimited YouTube playlists (7-day)",
  "Instant keyword search across all saves",
  "10 Gemini AI searches / month",
  "Up to 5 manual collections",
] as const;

const PRO_PLAN_FEATURES = [
  "Everything in Free",
  "Multiple social accounts (Main + Alt per platform, fully isolated)",
  "200 Gemini AI searches / month",
  "Native Mobile Share Sheet saving (iOS & Android)",
  "Unlimited manual collections",
  "MCP server access for AI assistants (coming soon)",
] as const;

function PricingCheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </svg>
  );
}

function SignedOutNavActions() {
  return (
    <>
      <a
        href="#pricing"
        data-slot="button"
        data-variant="ghost"
        className="landing-nav-link landing-nav-import"
      >
        Pricing
      </a>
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
        <a
          href="#pricing"
          data-slot="button"
          data-variant="ghost"
          className="landing-nav-link landing-nav-import"
        >
          Pricing
        </a>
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

function SignedOutPricingCta({ tier }: { tier: "free" | "pro" }) {
  return (
    <Link
      href="/signup"
      data-slot="button"
      className={
        tier === "pro"
          ? "landing-btn-primary landing-pricing-cta"
          : "landing-btn-secondary landing-pricing-cta"
      }
    >
      {tier === "pro" ? "Start with Pro" : "Get started free"}
    </Link>
  );
}

async function LandingPricingCta({ tier }: { tier: "free" | "pro" }) {
  const session = await getServerSession();
  if (session.status === "authenticated") {
    return (
      <Link
        href="/settings/billing"
        data-slot="button"
        className={
          tier === "pro"
            ? "landing-btn-primary landing-pricing-cta"
            : "landing-btn-secondary landing-pricing-cta"
        }
      >
        {tier === "pro" ? "Upgrade to Pro" : "Manage your plan"}
      </Link>
    );
  }

  return <SignedOutPricingCta tier={tier} />;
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
                A free, clutter-free website to organize all your saves across
                platforms. Auto-sync your <SketchPlatformMark platform="x" />{" "}
                bookmarks and <SketchPlatformMark platform="youtube" />{" "}
                playlists, drop in <SketchPlatformMark platform="instagram" />{" "}
                exports, <SketchPlatformMark platform="pinterest" /> pins, and{" "}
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
                No browser extensions or fragile scrapers. Auto-sync{" "}
                <SketchPlatformMark platform="x" /> bookmarks and{" "}
                <SketchPlatformMark platform="youtube" /> public or unlisted
                playlists on a schedule, or upload{" "}
                <SketchPlatformMark platform="instagram" /> JSON exports,{" "}
                <SketchPlatformMark platform="pinterest" /> pins,{" "}
                <SketchPlatformMark platform="tiktok" /> favorites, and Watch
                Later CSVs anytime, and search all your saves in one place.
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
                    Link any public or unlisted YouTube playlist URL for
                    automatic 7-day refreshes (no Google OAuth required) and
                    connect X for 14-day bookmark syncs, or upload Instagram
                    JSON exports, YouTube Watch Later CSVs, Pinterest pins HTML,
                    and TikTok Favorite Videos JSON on your own schedule —
                    everything lands in the same calm library.
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Your collections stay intact</h3>
                  <p>
                    Instagram collections, YouTube playlists, Pinterest boards,
                    and X Premium bookmark folders import with their structure
                    preserved. TikTok collection names import too—note that for
                    private TikTok collections, your videos still import into
                    Other while collection names stay preserved (unlike public
                    collections).
                  </p>
                </div>
                <div className="landing-principle">
                  <h3>Private, isolated, and free of bloat</h3>
                  <p>
                    Your archive is stored in your private library and served
                    directly — no third-party tracking, no noisy
                    recommendations, and on Pro you can keep separate Main and
                    Alt social accounts completely isolated per platform without
                    juggling multiple Saves Central logins.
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
          id="pricing"
          className="landing-section"
          aria-labelledby="pricing-heading"
        >
          <div className="landing-container">
            <div className="landing-section-head">
              <h2 id="pricing-heading" className="landing-section-title">
                Simple, honest pricing
              </h2>
              <p className="landing-section-copy">
                Collect, sync, and search your archive free forever. Upgrade to
                Pro when you want multiple social accounts per platform (Main +
                Alt), higher AI search limits, native mobile share saving, and
                upcoming MCP access for your AI assistants.
              </p>
            </div>

            <div className="landing-pricing-grid">
              <article className="landing-pricing-card">
                <div className="landing-pricing-card-head">
                  <div className="landing-pricing-title-row">
                    <h3 className="landing-pricing-plan-name">Free</h3>
                    <span className="landing-pricing-tag">Forever free</span>
                  </div>
                  <p className="landing-pricing-price">
                    <strong>$0</strong>
                    <span>/ month</span>
                  </p>
                  <p className="landing-pricing-summary">
                    A quiet, private library for all your platform exports plus
                    automatic X bookmark and YouTube playlist sync.
                  </p>
                </div>

                <ul className="landing-pricing-features">
                  {FREE_PLAN_FEATURES.map((feature) => (
                    <li key={feature}>
                      <span
                        className="landing-pricing-check"
                        aria-hidden="true"
                      >
                        <PricingCheckIcon />
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <div className="landing-pricing-card-footer">
                  <Suspense fallback={<SignedOutPricingCta tier="free" />}>
                    <LandingPricingCta tier="free" />
                  </Suspense>
                </div>
              </article>

              <article className="landing-pricing-card is-pro">
                <div className="landing-pricing-card-head">
                  <div className="landing-pricing-title-row">
                    <h3 className="landing-pricing-plan-name">Pro</h3>
                    <ProBadge size="md" />
                  </div>
                  <p className="landing-pricing-price">
                    <strong>$9</strong>
                    <span>/ month</span>
                  </p>
                  <p className="landing-pricing-summary">
                    For multi-account archives (Main + Alt per platform),
                    one-tap mobile saving, and upcoming MCP access for your AI
                    tools.
                  </p>
                </div>

                <ul className="landing-pricing-features">
                  {PRO_PLAN_FEATURES.map((feature) => (
                    <li key={feature}>
                      <span
                        className="landing-pricing-check"
                        aria-hidden="true"
                      >
                        <PricingCheckIcon />
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <div className="landing-pricing-card-footer">
                  <Suspense fallback={<SignedOutPricingCta tier="pro" />}>
                    <LandingPricingCta tier="pro" />
                  </Suspense>
                </div>
              </article>
            </div>

            <div className="landing-pricing-footnote">
              <p>
                Web billing is powered by Polar (Cards, Apple Pay, and Google
                Pay); mobile subscriptions are billed through the Apple App
                Store and Google Play. Cancel anytime.
              </p>
              <p className="landing-pricing-founding-note">
                Early supporters who joined before billing launched receive 1
                year of Pro free.
              </p>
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
                Direct answers on YouTube playlist auto-sync and Watch Later
                exports, X OAuth bookmark sync, Instagram and TikTok JSON
                exports, Pinterest pins archives, keyword and AI search, and
                account privacy.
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
                Create a free account to auto-sync your{" "}
                <SketchPlatformMark platform="x" /> bookmarks and{" "}
                <SketchPlatformMark platform="youtube" /> playlists, or drop in
                your <SketchPlatformMark platform="instagram" />,{" "}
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
                <a href="#pricing">Pricing</a>
                <a href="#faq">FAQ</a>
                <Link href="/privacy-policy">Privacy Policy</Link>
              </div>
              <div>
                <span className="landing-footer-heading">Free Organizers</span>
                <Link href="/organize">All organizers</Link>
                {ORGANIZE_PAGES.map((page) => (
                  <Link key={page.slug} href={`/organize/${page.slug}`}>
                    {page.shortTitle}
                  </Link>
                ))}
              </div>
              <div>
                <span className="landing-footer-heading">Alternatives</span>
                <Link href="/alternatives">Compare tools</Link>
                {COMPARISON_PAGES.map((page) => (
                  <Link key={page.slug} href={`/alternatives/${page.slug}`}>
                    {page.shortTitle}
                  </Link>
                ))}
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
