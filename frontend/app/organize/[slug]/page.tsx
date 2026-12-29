import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackNavButton } from "../../components/back-nav-button";
import { SITE_URL, serializeJsonLd } from "../../lib/seo";
import {
  ORGANIZE_PAGES,
  buildOrganizePageJsonLd,
  getOrganizePageBySlug,
} from "../../lib/seo-landing-pages";

export function generateStaticParams(): Array<{ slug: string }> {
  return ORGANIZE_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = getOrganizePageBySlug(slug);
  if (!page) {
    return {};
  }

  const canonicalPath = `/organize/${page.slug}`;
  return {
    title: {
      absolute: page.seoTitle,
    },
    description: page.description,
    keywords: [...page.keywords],
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "website",
      url: `${SITE_URL}${canonicalPath}`,
      title: page.seoTitle,
      description: page.description,
    },
    twitter: {
      card: "summary_large_image",
      title: page.seoTitle,
      description: page.description,
    },
  };
}

/**
 * Resolves the organizer slug inside a `<Suspense>` boundary so Next.js 16.5 partial
 * prefetching keeps the top navigation shell instant while prerendering dynamic segments.
 */
async function OrganizeDetailContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = getOrganizePageBySlug(slug);
  if (!page) {
    notFound();
  }

  const relatedPages = ORGANIZE_PAGES.filter(
    (entry) => entry.slug !== page.slug,
  );
  const jsonLd = serializeJsonLd(buildOrganizePageJsonLd(page));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />
      <article className="landing-container guide-article">
        <div className="guides-top-bar">
          <BackNavButton fallbackHref="/organize" label="Back" />
          <nav className="guides-breadcrumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span aria-hidden="true">/</span>
            <Link href="/organize">Organize</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{page.shortTitle}</span>
          </nav>
        </div>

        <header className="guide-article-head">
          <div className="guide-card-meta">
            <span>{page.platformLabel}</span>
            <span>{page.badge}</span>
            <time dateTime={page.updatedAt}>Updated {page.updatedAt}</time>
          </div>
          <h1 className="guides-title">{page.title}</h1>
          <p className="guides-lead">{page.summary}</p>
        </header>

        {page.sections.map((section) => (
          <section key={section.heading} className="guide-section">
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="guide-bullets">
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <section className="guide-section" aria-labelledby="setup-steps-heading">
          <h2 id="setup-steps-heading">How to get started in minutes</h2>
          <ol className="guide-steps">
            {page.steps.map((step, index) => (
              <li key={step.title} className="guide-step">
                <span className="guide-step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="guide-section" aria-labelledby="organize-faq-head">
          <h2 id="organize-faq-head">Frequently asked questions</h2>
          <div className="landing-faq-list">
            {page.faqs.map((faq) => (
              <details key={faq.question} className="landing-faq-item" open>
                <summary className="landing-faq-question">
                  {faq.question}
                </summary>
                <p className="landing-faq-answer">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>

        <div className="guide-cta-box">
          <div>
            <h2>{page.ctaHeading}</h2>
            <p>{page.ctaBody}</p>
          </div>
          <Link href={page.ctaHref} className="landing-btn-primary">
            {page.ctaLabel}
          </Link>
        </div>

        <aside className="guide-related" aria-labelledby="setup-guide-heading">
          <h2 id="setup-guide-heading">Step-by-step setup guide</h2>
          <ul className="guide-related-list">
            <li>
              <Link href={`/guides/${page.relatedGuideSlug}`}>
                {page.relatedGuideTitle}
              </Link>
            </li>
          </ul>
        </aside>

        <aside
          className="guide-related"
          aria-labelledby="more-organizers-heading"
        >
          <h2 id="more-organizers-heading">More free organizers</h2>
          <ul className="guide-related-list">
            {relatedPages.map((entry) => (
              <li key={entry.slug}>
                <Link href={`/organize/${entry.slug}`}>{entry.title}</Link>
              </li>
            ))}
          </ul>
        </aside>
      </article>
    </>
  );
}

export default function OrganizeDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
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
            <Link href="/organize" className="landing-nav-link">
              All organizers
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
        <Suspense
          fallback={
            <div className="landing-container guide-article" aria-busy="true" />
          }
        >
          <OrganizeDetailContent params={params} />
        </Suspense>
      </main>
    </div>
  );
}
