import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BackNavButton } from "../components/back-nav-button";
import { SITE_NAME, SITE_URL, serializeJsonLd } from "../lib/seo";
import {
  ALTERNATIVES_INDEX_DESCRIPTION,
  ALTERNATIVES_INDEX_TITLE,
  COMPARISON_PAGES,
} from "../lib/seo-comparisons";

export const metadata: Metadata = {
  title: ALTERNATIVES_INDEX_TITLE,
  description: ALTERNATIVES_INDEX_DESCRIPTION,
  alternates: {
    canonical: "/alternatives",
  },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/alternatives`,
    title: `${ALTERNATIVES_INDEX_TITLE} — ${SITE_NAME}`,
    description: ALTERNATIVES_INDEX_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: `${ALTERNATIVES_INDEX_TITLE} — ${SITE_NAME}`,
    description: ALTERNATIVES_INDEX_DESCRIPTION,
  },
};

export default function AlternativesIndexPage() {
  const jsonLd = serializeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
          {
            "@type": "ListItem",
            position: 2,
            name: "Alternatives",
            item: `${SITE_URL}/alternatives`,
          },
        ],
      },
      {
        "@type": "CollectionPage",
        name: `${ALTERNATIVES_INDEX_TITLE} — ${SITE_NAME}`,
        url: `${SITE_URL}/alternatives`,
        description: ALTERNATIVES_INDEX_DESCRIPTION,
        hasPart: COMPARISON_PAGES.map((page) => ({
          "@type": "WebPage",
          name: page.seoTitle,
          url: `${SITE_URL}/alternatives/${page.slug}`,
          description: page.description,
        })),
      },
    ],
  });

  return (
    <div className="landing-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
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
            <Link href="/guides" className="landing-nav-link">
              Guides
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

      <main id="main-content" className="guides-main" tabIndex={-1}>
        <div className="landing-container guides-container">
          <div className="guides-top-bar">
            <BackNavButton fallbackHref="/" label="Back" />
            <nav className="guides-breadcrumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">Alternatives</span>
            </nav>
          </div>

          <header className="guides-hero">
            <h1 className="guides-title">
              Honest comparisons &amp; free alternatives
            </h1>
            <p className="guides-lead">
              See how Saves Central compares with Raindrop.io, Dewey, MyMind,
              and Pocket when your goal is organizing saved Instagram posts, X
              bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites
              in one private library—starting at $0 forever.
            </p>
          </header>

          <ul className="guides-grid">
            {COMPARISON_PAGES.map((page) => (
              <li key={page.slug} className="guide-card">
                <div className="guide-card-meta">
                  <span>{page.badge}</span>
                  <span>{page.readingTime}</span>
                </div>
                <h2 className="guide-card-title">
                  <Link href={`/alternatives/${page.slug}`}>
                    {page.h1Title}
                  </Link>
                </h2>
                <p className="guide-card-summary">{page.cardSummary}</p>
                <Link
                  href={`/alternatives/${page.slug}`}
                  className="guide-card-link"
                >
                  Compare with {page.competitorName}
                </Link>
              </li>
            ))}
          </ul>

          <div className="guide-cta-box">
            <div>
              <h2>Want to try Saves Central free first?</h2>
              <p>
                Unlimited official archive imports, X 14-day OAuth sync,
                unlimited YouTube playlist 7-day sync, keyword search, and 10
                Gemini AI searches/month—$0 forever.
              </p>
            </div>
            <Link href="/signup" className="landing-btn-primary">
              Start free
            </Link>
          </div>

          <aside className="guide-related" aria-labelledby="setup-guides-link">
            <h2 id="setup-guides-link">Looking for platform setup steps?</h2>
            <ul className="guide-related-list">
              <li>
                <Link href="/guides">
                  Browse all Instagram, X, YouTube, Pinterest &amp; TikTok setup
                  guides
                </Link>
              </li>
            </ul>
          </aside>
        </div>
      </main>
    </div>
  );
}
