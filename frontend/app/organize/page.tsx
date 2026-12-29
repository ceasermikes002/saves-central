import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BackNavButton } from "../components/back-nav-button";
import { SITE_NAME, SITE_URL, serializeJsonLd } from "../lib/seo";
import { ORGANIZE_PAGES } from "../lib/seo-landing-pages";

const INDEX_TITLE = "Free Organizers for All Your Social Saves | Saves Central";
const INDEX_DESCRIPTION =
  "Free organizers for Instagram saved posts, X bookmarks, TikTok favorites, YouTube playlists, and Pinterest pins. Sync, import, and search privately for $0.";

export const metadata: Metadata = {
  title: {
    absolute: INDEX_TITLE,
  },
  description: INDEX_DESCRIPTION,
  keywords: [
    "free website to organize all my saves",
    "free website to organise all my saves",
    "free social media bookmark manager",
    "free Instagram saved posts viewer",
    "free X bookmarks organizer",
    "free TikTok favorites organizer",
    "free YouTube playlist organizer",
    "free Pinterest pins organizer",
  ],
  alternates: {
    canonical: "/organize",
  },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/organize`,
    title: INDEX_TITLE,
    description: INDEX_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: INDEX_TITLE,
    description: INDEX_DESCRIPTION,
  },
};

export default function OrganizeIndexPage() {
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
            name: "Organize",
            item: `${SITE_URL}/organize`,
          },
        ],
      },
      {
        "@type": "CollectionPage",
        name: `Free Social Saves Organizers — ${SITE_NAME}`,
        url: `${SITE_URL}/organize`,
        description: INDEX_DESCRIPTION,
        hasPart: ORGANIZE_PAGES.map((page) => ({
          "@type": "WebPage",
          name: page.title,
          url: `${SITE_URL}/organize/${page.slug}`,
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
              <span aria-current="page">Organize</span>
            </nav>
          </div>

          <header className="guides-hero">
            <h1 className="guides-title">
              Free organizers for every platform you save on
            </h1>
            <p className="guides-lead">
              Choose a platform below—or unify all five at once—to auto-sync X
              bookmarks and YouTube playlists, import official exports from
              Instagram, Pinterest, TikTok, and Watch Later, and search every
              collection privately for $0 free forever.
            </p>
          </header>

          <ul className="guides-grid">
            {ORGANIZE_PAGES.map((page) => (
              <li key={page.slug} className="guide-card">
                <div className="guide-card-meta">
                  <span>{page.platformLabel}</span>
                  <span>{page.badge}</span>
                </div>
                <h2 className="guide-card-title">
                  <Link href={`/organize/${page.slug}`}>{page.title}</Link>
                </h2>
                <p className="guide-card-summary">{page.summary}</p>
                <Link
                  href={`/organize/${page.slug}`}
                  className="guide-card-link"
                >
                  Explore organizer
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </div>
  );
}
