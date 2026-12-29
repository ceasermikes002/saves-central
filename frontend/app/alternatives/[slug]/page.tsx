import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackNavButton } from "../../components/back-nav-button";
import {
  PUBLIC_GUIDES,
  SITE_URL,
  serializeJsonLd,
} from "../../lib/seo";
import {
  COMPARISON_PAGES,
  buildComparisonJsonLd,
  getComparisonBySlug,
} from "../../lib/seo-comparisons";

export function generateStaticParams(): Array<{ slug: string }> {
  return COMPARISON_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = getComparisonBySlug(slug);
  if (!page) {
    return {};
  }

  const canonicalPath = `/alternatives/${page.slug}`;
  return {
    // Use `absolute` so the exact target `<title>` stays <= 58 chars without
    // appending the root layout suffix.
    title: {
      absolute: page.seoTitle,
    },
    description: page.description,
    keywords: [...page.keywords],
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "article",
      url: `${SITE_URL}${canonicalPath}`,
      title: page.seoTitle,
      description: page.description,
      publishedTime: page.publishedAt,
      modifiedTime: page.updatedAt,
    },
    twitter: {
      card: "summary_large_image",
      title: page.seoTitle,
      description: page.description,
    },
  };
}

/**
 * Resolves the comparison slug inside a `<Suspense>` boundary so Next.js 16.5
 * partial prefetching keeps the navigation header instant on dynamic route shells.
 */
async function ComparisonDetailContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = getComparisonBySlug(slug);
  if (!page) {
    notFound();
  }

  const otherComparisons = COMPARISON_PAGES.filter(
    (entry) => entry.slug !== page.slug,
  );
  const relatedGuides = page.guideBridge.relatedGuideSlugs
    .map((guideSlug) => PUBLIC_GUIDES.find((g) => g.slug === guideSlug))
    .filter((entry): entry is (typeof PUBLIC_GUIDES)[number] => Boolean(entry));

  const jsonLd = serializeJsonLd(buildComparisonJsonLd(page));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />
      <article className="landing-container guide-article">
        <div className="guides-top-bar">
          <BackNavButton fallbackHref="/alternatives" label="Back" />
          <nav className="guides-breadcrumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span aria-hidden="true">/</span>
            <Link href="/alternatives">Alternatives</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{page.shortTitle}</span>
          </nav>
        </div>

        <header className="guide-article-head">
          <div className="guide-card-meta">
            <span>{page.badge}</span>
            <span>{page.readingTime}</span>
            <time dateTime={page.updatedAt}>Updated {page.updatedAt}</time>
          </div>
          <h1 className="guides-title">{page.h1Title}</h1>
          <p className="guides-lead">{page.summary}</p>
        </header>

        <section
          aria-labelledby="quick-verdict-heading"
          className="rounded-[14px] border border-[#e4e4e0] bg-[#f2f2f0] p-5"
        >
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-[#B4F81A] px-2.5 py-0.5 text-[11.5px] font-semibold tracking-tight text-[#050406]">
              Quick verdict
            </span>
          </div>
          <h2 id="quick-verdict-heading" className="sr-only">
            Quick verdict: Saves Central vs. {page.competitorName}
          </h2>
          <p className="m-0 text-[14.5px] leading-[1.65] text-[#050406]">
            {page.verdict}
          </p>
        </section>

        <section
          className="guide-section"
          aria-labelledby="comparison-table-heading"
        >
          <h2 id="comparison-table-heading">
            Saves Central vs. {page.competitorName}: Side-by-side comparison
          </h2>
          <p>
            A straightforward look at how both tools handle social media
            imports, syncing, search, collections, and pricing.
          </p>

          <div
            className="mt-4 overflow-x-auto rounded-[14px] border border-[#e4e4e0] bg-[#FFFDF8]"
            role="region"
            aria-labelledby="comparison-table-heading"
            tabIndex={0}
          >
            <table className="w-full min-w-[580px] border-collapse text-left text-[14px] leading-[1.55]">
              <caption className="sr-only">
                Feature-by-feature comparison between Saves Central and{" "}
                {page.competitorName}
              </caption>
              <thead>
                <tr className="border-b border-[#e4e4e0] bg-[#f2f2f0]">
                  <th
                    scope="col"
                    className="w-[24%] px-4 py-3.5 text-[12.5px] font-semibold uppercase tracking-[0.04em] text-[#666662]"
                  >
                    Feature
                  </th>
                  <th
                    scope="col"
                    className="w-[38%] border-l border-[#e4e4e0] bg-[#B4F81A]/25 px-4 py-3.5 text-[13.5px] font-semibold text-[#050406]"
                  >
                    Saves Central
                  </th>
                  <th
                    scope="col"
                    className="w-[38%] border-l border-[#e4e4e0] px-4 py-3.5 text-[13.5px] font-semibold text-[#050406]"
                  >
                    {page.competitorName}
                  </th>
                </tr>
              </thead>
              <tbody>
                {page.comparisonRows.map((row) => (
                  <tr
                    key={row.feature}
                    className="border-t border-[#e4e4e0] align-top"
                  >
                    <th
                      scope="row"
                      className="px-4 py-3.5 font-semibold text-[#050406]"
                    >
                      {row.feature}
                    </th>
                    <td className="border-l border-[#e4e4e0] bg-[#B4F81A]/[0.07] px-4 py-3.5 text-[#050406]">
                      {row.savesCentral}
                    </td>
                    <td className="border-l border-[#e4e4e0] px-4 py-3.5 text-[#666662]">
                      {row.competitor}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="guide-section">
          <h2>{page.chooseSavesCentral.heading}</h2>
          <p>{page.chooseSavesCentral.intro}</p>
          <ul className="guide-bullets">
            {page.chooseSavesCentral.bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
        </section>

        <section className="guide-section">
          <h2>{page.chooseCompetitor.heading}</h2>
          <p>{page.chooseCompetitor.intro}</p>
          <ul className="guide-bullets">
            {page.chooseCompetitor.bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
        </section>

        <section className="guide-section">
          <h2>{page.guideBridge.heading}</h2>
          {page.guideBridge.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {relatedGuides.length > 0 && (
            <ul className="guide-bullets">
              {relatedGuides.map((guide) => (
                <li key={guide.slug}>
                  <Link
                    href={`/guides/${guide.slug}`}
                    className="font-medium text-[#050406] underline underline-offset-3"
                  >
                    {guide.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {page.faqs.length > 0 && (
          <section
            className="guide-section"
            aria-labelledby="comparison-faq-head"
          >
            <h2 id="comparison-faq-head">Common questions</h2>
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
        )}

        <div className="guide-cta-box">
          <div>
            <h2>{page.ctaHeading}</h2>
            <p>{page.ctaDescription}</p>
          </div>
          <Link href={page.ctaHref} className="landing-btn-primary">
            {page.ctaLabel}
          </Link>
        </div>

        <aside className="guide-related" aria-labelledby="related-comparisons">
          <h2 id="related-comparisons">More comparisons &amp; guides</h2>
          <ul className="guide-related-list">
            {otherComparisons.map((entry) => (
              <li key={entry.slug}>
                <Link href={`/alternatives/${entry.slug}`}>
                  {entry.h1Title}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/guides">
                All platform import &amp; sync guides (Instagram, X, YouTube,
                Pinterest &amp; TikTok)
              </Link>
            </li>
          </ul>
        </aside>
      </article>
    </>
  );
}

export default function ComparisonDetailPage({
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
            <Link href="/alternatives" className="landing-nav-link">
              All alternatives
            </Link>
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
        <Suspense
          fallback={
            <div className="landing-container guide-article" aria-busy="true" />
          }
        >
          <ComparisonDetailContent params={params} />
        </Suspense>
      </main>
    </div>
  );
}
