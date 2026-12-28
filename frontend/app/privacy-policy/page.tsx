import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BackNavButton } from "../components/back-nav-button";
import { SITE_NAME, SITE_URL, serializeJsonLd } from "../lib/seo";

const POLICY_UPDATED_AT = "2026-12-28";
const POLICY_UPDATED_LABEL = "December 28, 2026";
const PRIVACY_CONTACT_EMAIL = "privacy@saves-central.xyz";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Saves Central collects, uses, secures, and deletes account information, uploaded platform exports, linked YouTube playlists, and authorized OAuth integrations including X and Pinterest.",
  alternates: {
    canonical: "/privacy-policy",
  },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/privacy-policy`,
    title: `Privacy Policy — ${SITE_NAME}`,
    description:
      "Privacy Policy for Saves Central covering account data, uploaded exports, linked YouTube playlists, OAuth integrations (X and Pinterest), security, and permanent account deletion.",
  },
};

export default function PrivacyPolicyPage() {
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
            name: "Privacy Policy",
            item: `${SITE_URL}/privacy-policy`,
          },
        ],
      },
      {
        "@type": "WebPage",
        name: `Privacy Policy — ${SITE_NAME}`,
        url: `${SITE_URL}/privacy-policy`,
        dateModified: POLICY_UPDATED_AT,
        description:
          "Privacy Policy explaining how Saves Central handles personal information, uploaded social exports, and OAuth integrations.",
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
        <article className="landing-container guide-article">
          <div className="guides-top-bar">
            <BackNavButton fallbackHref="/" label="Back" />
            <nav className="guides-breadcrumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">Privacy Policy</span>
            </nav>
          </div>

          <header className="guide-article-head">
            <div className="guide-card-meta">
              <span>Legal</span>
              <time dateTime={POLICY_UPDATED_AT}>
                Last updated {POLICY_UPDATED_LABEL}
              </time>
            </div>
            <h1 className="guides-title">Privacy Policy</h1>
            <p className="guides-lead">
              Saves Central is a private personal library for collecting,
              searching, and organizing your saved posts across platforms. Your
              saved items and connected accounts belong strictly to you—we never
              sell your data or expose your library publicly.
            </p>
          </header>

          <section className="guide-section">
            <h2>1. Information We Collect</h2>
            <p>
              We only collect the information required to operate your private
              Saves Central account and the platform imports or integrations you
              explicitly choose to use:
            </p>
            <ul className="guide-bullets">
              <li>
                <strong>Account information:</strong> Your email address, a
                cryptographically hashed password, an optional display name, and
                session records needed to keep you signed in securely.
              </li>
              <li>
                <strong>Uploaded platform export files:</strong> Official data
                exports that you manually upload, such as Instagram{" "}
                <code>saved_posts.json</code> /{" "}
                <code>saved_collections.json</code>, optional YouTube Google
                Takeout playlist CSV files (such as{" "}
                <code>Watch later-videos.csv</code>), Pinterest privacy archive{" "}
                <code>pins/*.html</code> files, and TikTok{" "}
                <code>user_data_tiktok.json</code> exports. When parsing
                Pinterest exports, Saves Central automatically strips and
                discards the <code>Ip Address</code> field before storing any
                pin metadata.
              </li>
              <li>
                <strong>Linked YouTube playlists (YouTube Data API v3):</strong>{" "}
                When you paste a public or unlisted YouTube playlist URL for
                automatic syncing, we store the playlist identifier and retrieve
                playlist and video metadata (titles, channel names,
                descriptions, hashtags, thumbnails, and timestamps) from the
                YouTube Data API v3. We do not use Google OAuth and never
                collect or store Google account credentials or Google OAuth
                tokens.
              </li>
              <li>
                <strong>Authorized OAuth integrations:</strong> When you
                connect a third-party account via official OAuth 2.0 (such as X
                or Pinterest), we receive the access and refresh tokens granted
                by your consent screen along with the read-only profile,
                bookmark, board, or Pin metadata covered by the scopes you
                approve.
              </li>
              <li>
                <strong>Library organization data:</strong> Custom collections
                you create, item moves, and search queries you run inside your
                library.
              </li>
              <li>
                <strong>Basic product analytics:</strong> Privacy-focused,
                aggregated page performance and usage metrics via Vercel
                Analytics. We do not run third-party advertising trackers.
              </li>
            </ul>
          </section>

          <section className="guide-section">
            <h2>2. Third-Party Platform Integrations (YouTube, X &amp; Pinterest)</h2>
            <p>
              Saves Central connects to third-party platforms only when you
              explicitly link a public or unlisted YouTube playlist URL,
              initiate an OAuth 2.0 connection, or upload your own export files.
              We never ask for your social media passwords.
            </p>
            <ul className="guide-bullets">
              <li>
                <strong>YouTube Data API v3 playlist sync:</strong> When you
                link a public or unlisted YouTube playlist URL, Saves Central
                queries Google&apos;s YouTube Data API v3 server-side using an
                application API key—without Google OAuth—to sync playlist video
                metadata every 7 days and when you trigger a manual refresh. We
                never request access to your private Google account or Watch
                Later playlist, and unlinking a playlist immediately stops
                future automatic syncs.
              </li>
              <li>
                <strong>Pinterest API integration:</strong> When you connect
                Pinterest via OAuth 2.0, Saves Central requests read-only
                permissions (<code>user_accounts:read</code>,{" "}
                <code>boards:read</code>, <code>boards:read_secret</code>,{" "}
                <code>pins:read</code>, and <code>pins:read_secret</code>) to
                access and display your own boards and saved Pins inside your
                private workspace with direct links back to Pinterest. We do not
                publish, modify, or delete content on your Pinterest account,
                and we do not access other users&apos; private Pinterest data.
              </li>
              <li>
                <strong>X (Twitter) API integration:</strong> When you connect X
                via OAuth 2.0 PKCE, Saves Central requests read-only bookmark
                and folder scopes to sync your own bookmarks into your private
                library.
              </li>
              <li>
                <strong>Revoking access:</strong> You can unlink any synced
                YouTube playlist or disconnect any OAuth platform at any time
                from Saves Central, which immediately stops scheduled syncs and
                removes stored OAuth tokens from our servers. You can also
                revoke Saves Central&apos;s OAuth access directly in your
                Pinterest or X account security settings.
              </li>
            </ul>
          </section>

          <section className="guide-section">
            <h2>3. How We Use Your Information</h2>
            <p>We use your information strictly to provide and maintain Saves Central:</p>
            <ul className="guide-bullets">
              <li>
                Authenticate your account, verify your email address, and
                process password recovery requests.
              </li>
              <li>
                Import, display, search, and organize your saved items and
                collections inside your private workspace.
              </li>
              <li>
                Run optional AI-assisted search when you explicitly submit an AI
                search query in your library.
              </li>
              <li>
                Maintain security, prevent abuse, and diagnose technical issues.
              </li>
            </ul>
            <p>
              We do <strong>not</strong> sell, rent, or trade your personal
              information or connected social data, we do not serve third-party
              ads, and we do not use your Pinterest or other social platform
              data to train artificial intelligence or machine learning models.
            </p>
          </section>

          <section className="guide-section">
            <h2>4. Service Providers &amp; Embedded Content</h2>
            <p>
              We rely on a small set of infrastructure providers solely to
              operate the service:
            </p>
            <ul className="guide-bullets">
              <li>
                <strong>Application &amp; database hosting:</strong> Secure
                cloud hosting and managed PostgreSQL storage for account and
                library records.
              </li>
              <li>
                <strong>Transactional email (Resend):</strong> Used exclusively
                to deliver email verification and password reset messages.
              </li>
              <li>
                <strong>Optional AI search (Google Gemini API):</strong> Used
                only when you explicitly run an AI search, sending your query
                and relevant text snippets from your library to return matching
                results.
              </li>
              <li>
                <strong>Analytics (Vercel Analytics):</strong> Aggregated
                traffic and web performance telemetry.
              </li>
              <li>
                <strong>Platform embeds &amp; media links:</strong> Displaying
                saved posts may load official embeds or media directly from the
                origin platform (such as Instagram, privacy-enhanced YouTube{" "}
                <code>youtube-nocookie.com</code> players, X, or Pinterest{" "}
                <code>i.pinimg.com</code>). Requests to those domains are
                governed by the respective platform&apos;s privacy policy.
              </li>
            </ul>
          </section>

          <section className="guide-section">
            <h2>5. Data Security</h2>
            <p>
              We protect your data using industry-standard technical safeguards:
            </p>
            <ul className="guide-bullets">
              <li>HTTPS/TLS encryption for all data in transit.</li>
              <li>
                Signed, HTTP-only, <code>SameSite=Lax</code> session cookies and
                strong password hashing.
              </li>
              <li>
                AES-256-GCM encryption at rest for third-party OAuth access and
                refresh tokens.
              </li>
              <li>
                Strict per-user database isolation across all library,
                collection, import, and integration endpoints.
              </li>
            </ul>
          </section>

          <section className="guide-section">
            <h2>6. Data Retention &amp; Account Deletion</h2>
            <p>
              We retain your account and library data only for as long as your
              account remains active or as needed to provide the service.
            </p>
            <ul className="guide-bullets">
              <li>
                <strong>Disconnect an integration or unlink a playlist:</strong>{" "}
                Unlinking a YouTube playlist immediately stops future background
                syncs, and disconnecting an OAuth integration from Settings
                immediately deletes its stored access and refresh tokens.
              </li>
              <li>
                <strong>Delete your account:</strong> You can permanently
                delete your Saves Central account at any time from{" "}
                <Link href="/settings/profile">Profile settings</Link>. Account
                deletion permanently removes your profile, active sessions,
                OAuth tokens, linked playlist syncs, saved items, collections,
                and import records from our active database.
              </li>
            </ul>
          </section>

          <section className="guide-section">
            <h2>7. Children&apos;s Privacy</h2>
            <p>
              Saves Central is not intended for children under 13 years of age
              (or the minimum age required in your jurisdiction), and we do not
              knowingly collect personal information from children. If you
              believe a child has provided personal information to us, please
              contact us so we can delete it promptly.
            </p>
          </section>

          <section className="guide-section">
            <h2>8. Changes to This Policy &amp; Contact</h2>
            <p>
              We may update this Privacy Policy from time to time to reflect
              changes to our features, integrations, or legal requirements.
              Whenever we update it, we will revise the &ldquo;Last
              updated&rdquo; date at the top of this page.
            </p>
            <p>
              If you have questions about this Privacy Policy, your data rights,
              or a deletion request, contact us at{" "}
              <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>
                {PRIVACY_CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </article>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <div className="landing-footer-bottom">
            <span>© Saves Central</span>
            <Link href="/">Home</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
