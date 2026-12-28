import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BackNavButton } from "../components/back-nav-button";
import {
  PUBLIC_GUIDES,
  SITE_NAME,
  SITE_URL,
  serializeJsonLd,
} from "../lib/seo";

export const metadata: Metadata = {
  title:
    "Guides — Sync X & YouTube Playlists and Export Instagram, Pinterest & TikTok Saves",
  description:
    "Step-by-step guides for auto-syncing public or unlisted YouTube playlists (plus Watch Later via Google Takeout CSV), syncing X (Twitter) bookmarks via OAuth 2.0 PKCE, exporting Instagram saved_posts.json and saved_collections.json, Pinterest pins HTML archives, and TikTok Favorite Videos JSON, and searching your saves across platforms.",
  alternates: {
    canonical: "/guides",
  },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/guides`,
    title: `Guides — ${SITE_NAME}`,
    description:
      "Step-by-step guides for auto-syncing X bookmarks and YouTube playlists, exporting Instagram, Pinterest, TikTok, and Watch Later saves, and organizing your private library.",
  },
};

export default function GuidesIndexPage() {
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
            name: "Guides",
            item: `${SITE_URL}/guides`,
          },
        ],
      },
      {
        "@type": "CollectionPage",
        name: "Saves Central Guides",
        url: `${SITE_URL}/guides`,
        description:
          "Practical setup and organization guides for YouTube playlist auto-sync, X OAuth bookmark sync, Instagram, Pinterest, TikTok, and Watch Later exports, and cross-platform search.",
        hasPart: PUBLIC_GUIDES.map((guide) => ({
          "@type": "Article",
          headline: guide.title,
          url: `${SITE_URL}/guides/${guide.slug}`,
          description: guide.description,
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
            <Link href="/" className="landing-nav-link">
              Home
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
              <span aria-current="page">Guides</span>
            </nav>
          </div>

          <header className="guides-hero">
            <h1 className="guides-title">
              Setup &amp; organization guides
            </h1>
            <p className="guides-lead">
              Step-by-step instructions for auto-syncing public or unlisted
              YouTube playlists without Google OAuth (plus importing Watch Later
              via Google Takeout CSV), connecting X bookmarks with official
              OAuth 2.0, exporting your Instagram saves in JSON, importing
              Pinterest pins from your data archive, importing TikTok Favorite
              Videos in JSON, and organizing everything in one searchable
              library.
            </p>
          </header>

          <ul className="guides-grid">
            {PUBLIC_GUIDES.map((guide) => (
              <li key={guide.slug} className="guide-card">
                <div className="guide-card-meta">
                  <span>{guide.category}</span>
                  <span>{guide.readingTime}</span>
                  {guide.video && (
                    <span className="guide-card-video-badge">
                      Video · {guide.video.durationLabel}
                    </span>
                  )}
                </div>
                <h2 className="guide-card-title">
                  <Link href={`/guides/${guide.slug}`}>{guide.title}</Link>
                </h2>
                <p className="guide-card-summary">{guide.summary}</p>
                <Link
                  href={`/guides/${guide.slug}`}
                  className="guide-card-link"
                >
                  Read guide
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </div>
  );
}
