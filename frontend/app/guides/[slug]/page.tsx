import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackNavButton } from "../../components/back-nav-button";
import { GuideVideoPlayer } from "../../components/guide-video-player";
import {
  PUBLIC_GUIDES,
  SITE_NAME,
  SITE_URL,
  buildGuideJsonLd,
  getGuideBySlug,
  serializeJsonLd,
} from "../../lib/seo";

export function generateStaticParams(): Array<{ slug: string }> {
  return PUBLIC_GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const guide = getGuideBySlug(slug);
  if (!guide) {
    return {};
  }

  const canonicalPath = `/guides/${guide.slug}`;
  const ogImageUrl = `${SITE_URL}${canonicalPath}/opengraph-image`;
  return {
    title: guide.title,
    description: guide.description,
    keywords: [...guide.keywords],
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: "article",
      url: `${SITE_URL}${canonicalPath}`,
      title: `${guide.title} — ${SITE_NAME}`,
      description: guide.description,
      publishedTime: guide.publishedAt,
      modifiedTime: guide.updatedAt,
      authors: [SITE_NAME],
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: guide.title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${guide.title} — ${SITE_NAME}`,
      description: guide.description,
      images: [ogImageUrl],
    },
  };
}

/**
 * Resolves the guide slug inside a `<Suspense>` boundary so Next.js 16.5 partial prefetching
 * keeps the navigation header instant even when validating dynamic route shells.
 */
async function GuideDetailContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const guide = getGuideBySlug(slug);
  if (!guide) {
    notFound();
  }

  const relatedGuides = PUBLIC_GUIDES.filter(
    (entry) => entry.slug !== guide.slug,
  );
  const jsonLd = serializeJsonLd(buildGuideJsonLd(guide));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />
      <article className="landing-container guide-article">
        <div className="guides-top-bar">
          <BackNavButton fallbackHref="/guides" label="Back" />
          <nav className="guides-breadcrumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link>
            <span aria-hidden="true">/</span>
            <Link href="/guides">Guides</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{guide.shortTitle}</span>
          </nav>
        </div>

        <header className="guide-article-head">
          <div className="guide-card-meta">
            <span>{guide.category}</span>
            <span>{guide.readingTime}</span>
            {guide.video && (
              <span className="guide-card-video-badge">
                Video · {guide.video.durationLabel}
              </span>
            )}
            <time dateTime={guide.updatedAt}>Updated {guide.updatedAt}</time>
          </div>
          <h1 className="guides-title">{guide.title}</h1>
          <p className="guides-lead">{guide.summary}</p>
        </header>

        {guide.video && (
          <section
            className="guide-section guide-video-section"
            aria-labelledby="video-walkthrough-heading"
          >
            <h2 id="video-walkthrough-heading">Video walkthrough</h2>
            <GuideVideoPlayer video={guide.video} variant="article" />
          </section>
        )}

        {guide.steps && guide.steps.length > 0 && (
          <section className="guide-section" aria-labelledby="steps-heading">
            <h2 id="steps-heading">Step-by-step instructions</h2>
            <ol className="guide-steps">
              {guide.steps.map((step, index) => (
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
        )}

        {guide.sections.map((section) => (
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

        {guide.faqs.length > 0 && (
          <section className="guide-section" aria-labelledby="guide-faq-head">
            <h2 id="guide-faq-head">Common questions</h2>
            <div className="landing-faq-list">
              {guide.faqs.map((faq) => (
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
            <h2>Ready to try it in your library?</h2>
            <p>
              Keep your saved posts and bookmarks searchable, private, and out
              of the feed.
            </p>
          </div>
          <Link href={guide.ctaHref} className="landing-btn-primary">
            {guide.ctaLabel}
          </Link>
        </div>

        <aside className="guide-related" aria-labelledby="related-guides">
          <h2 id="related-guides">More guides</h2>
          <ul className="guide-related-list">
            {relatedGuides.map((entry) => (
              <li key={entry.slug}>
                <Link href={`/guides/${entry.slug}`}>{entry.title}</Link>
              </li>
            ))}
          </ul>
        </aside>
      </article>
    </>
  );
}

export default function GuideDetailPage({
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
            <Link href="/guides" className="landing-nav-link">
              All guides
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
          <GuideDetailContent params={params} />
        </Suspense>
      </main>
    </div>
  );
}
