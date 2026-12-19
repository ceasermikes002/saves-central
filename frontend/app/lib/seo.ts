import type { Metadata } from "next";

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  (process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : "https://saves-central.xyz")
).replace(/\/+$/, "");

export const SITE_NAME = "Saves Central";
export const SITE_TITLE_DEFAULT =
  "Saves Central — Save, Sync & Search Instagram Saves and X Bookmarks";
export const SITE_DESCRIPTION =
  "A fast, private library for your Instagram saved posts, Reels, and X (Twitter) bookmarks. Sync X via OAuth 2.0, import Instagram JSON exports, search across platforms with accent-insensitive matching, and organize custom collections out of the feed.";

export const SITE_KEYWORDS = [
  "Saves Central",
  "Instagram saved posts viewer",
  "export Instagram saved posts JSON",
  "Instagram Reels archive",
  "X bookmarks manager",
  "Twitter bookmarks sync",
  "search X bookmarks",
  "social media bookmark manager",
  "organize Instagram collections",
  "private social saves library",
] as const;

export const SITE_UPDATED_AT = "2026-12-11";

export interface FaqEntry {
  question: string;
  answer: string;
}

export interface GuideStep {
  title: string;
  body: string;
}

export interface GuideSection {
  heading: string;
  paragraphs: readonly string[];
  bullets?: readonly string[];
}

export interface GuideEntry {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  summary: string;
  category: "Instagram" | "X (Twitter)" | "Workflow";
  readingTime: string;
  publishedAt: string;
  updatedAt: string;
  keywords: readonly string[];
  steps?: readonly GuideStep[];
  sections: readonly GuideSection[];
  faqs: readonly FaqEntry[];
  ctaLabel: string;
  ctaHref: string;
}

/**
 * Shared FAQ entries rendered visibly on the landing page and embedded in `FAQPage` JSON-LD
 * so visible copy and structured data stay strictly synchronized.
 */
export const LANDING_FAQS: readonly FaqEntry[] = [
  {
    question: "How does Saves Central import Instagram saved posts and Reels?",
    answer:
      "Saves Central imports Instagram's official JSON export files (saved_posts.json and saved_collections.json) downloaded from Instagram Accounts Center. No browser extensions, third-party scrapers, or Instagram password sharing are required, and re-importing later deduplicates automatically without overwriting custom collections.",
  },
  {
    question: "How does X (Twitter) bookmark sync work?",
    answer:
      "Connect your X account using official OAuth 2.0 PKCE authorization. Saves Central imports up to X's 800 most recent bookmarks, stores tokens encrypted with AES-256-GCM, refreshes automatically every 14 days, and supports manual refreshes every 24 hours.",
  },
  {
    question: "What is the Other collection in Saves Central?",
    answer:
      "Other holds saved Instagram posts and X bookmarks that do not belong to any collection yet. You can browse Other directly in your library or bulk-sort items from Other into custom collections under Settings without altering your exported collections.",
  },
  {
    question: "Does Saves Central work with free X accounts or only X Premium?",
    answer:
      "Saves Central works with both free X accounts and X Premium. X Premium bookmark folders import automatically as collections, while bookmarks from free accounts land in Other where you can organize them into unlimited custom collections.",
  },
  {
    question: "Can I search across Instagram saves and X bookmarks at once?",
    answer:
      "Yes. All Saves lets you search captions, post titles, creator names, handles, hashtags, and collection names across Instagram and X together. Search is case-insensitive and accent-insensitive, so queries like 'cafe' match 'Café'.",
  },
  {
    question: "Is my saved library private and can I delete my account?",
    answer:
      "Every library is private to your authenticated account with strict per-user database isolation and signed HTTP-only session cookies. You can disconnect X anytime or permanently delete your account and all stored saves from Settings.",
  },
];

/**
 * Public, statically prerendered guides designed for both human readers and search/AI answer engines.
 */
export const PUBLIC_GUIDES: readonly GuideEntry[] = [
  {
    slug: "export-instagram-saved-posts",
    title: "How to Export and Browse Instagram Saved Posts & Reels (JSON Guide)",
    shortTitle: "Export Instagram saved posts",
    description:
      "Step-by-step instructions to download saved_posts.json and saved_collections.json from Instagram Accounts Center and browse, search, and organize them privately in Saves Central.",
    summary:
      "Download your official Instagram JSON export from Accounts Center, upload saved_posts.json and saved_collections.json into Saves Central, and browse every Reel, post, and collection on desktop without infinite scrolling.",
    category: "Instagram",
    readingTime: "3 min read",
    publishedAt: "2026-12-11",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "export Instagram saved posts",
      "Instagram saved_posts.json",
      "Instagram saved_collections.json",
      "browse Instagram saved Reels on desktop",
      "search Instagram saved posts",
    ],
    steps: [
      {
        title: "Open Instagram Accounts Center export settings",
        body: "In Instagram, go to Settings → Accounts Center → Your information and permissions → Export your information (or Download your information).",
      },
      {
        title: "Select Saved under Your Instagram activity in JSON format",
        body: "Choose Some of your information, check Saved under Your Instagram activity, and pick JSON (not HTML) as the output format so collections and timestamps stay structured.",
      },
      {
        title: "Locate both JSON files inside your unzipped archive",
        body: "Download and unzip Instagram's archive, then open your_instagram_activity/saved/ to find saved_posts.json and saved_collections.json.",
      },
      {
        title: "Drop both files into Saves Central",
        body: "Open Import & sync in Saves Central, select Instagram, and upload both JSON files. Saves Central imports every post, repairs garbled Latin-1/Windows-1252 mojibake in captions, preserves your collections, and puts uncollected posts in Other.",
      },
    ],
    sections: [
      {
        heading: "Why use Instagram's official JSON export instead of browser scrapers?",
        paragraphs: [
          "Browser extensions that scrape Instagram's private web endpoints break frequently and risk triggering account rate limits or security checkpoints. Instagram's official Accounts Center export gives you a clean, complete snapshot of every saved post URL, timestamp, creator, caption, and collection without risking your account.",
          "Whenever you want to catch up weeks or months later, download a fresh export and re-import it into Saves Central. Existing items deduplicate cleanly, and any custom collections or manual moves you made out of Other remain intact.",
        ],
      },
      {
        heading: "What Saves Central preserves and fixes on import",
        paragraphs: [
          "Instagram JSON exports frequently contain UTF-8 text double-encoded as Latin-1 (mojibake), turning emojis and accented words like 'Café' into unreadable characters. Saves Central automatically repairs recognizable mojibake in normalized captions while keeping the raw export record intact.",
        ],
        bullets: [
          "Canonical post and Reel permalinks for clean desktop embeds and direct links",
          "Exported Instagram collections kept read-only so source structure never drifts",
          "Uncollected saves routed into Other for fast manual sorting into custom collections",
          "Discrepancy report showing any collection links missing from saved_posts.json",
        ],
      },
    ],
    faqs: [
      {
        question: "Why do I need both saved_posts.json and saved_collections.json?",
        answer:
          "Instagram stores the master list of saved items and metadata in saved_posts.json, while saved_collections.json maps which posts belong to each named collection. Uploading both lets Saves Central build every collection accurately and identify uncollected saves for Other.",
      },
      {
        question: "Will re-importing a newer Instagram export create duplicate posts?",
        answer:
          "No. Saves Central deduplicates saved items per user and platform using canonical post identities, updates metadata cleanly, and preserves any custom collections you created.",
      },
    ],
    ctaLabel: "Import Instagram saves",
    ctaHref: "/library?view=import&platform=instagram",
  },
  {
    slug: "sync-x-bookmarks",
    title: "How to Sync, Search & Organize X (Twitter) Bookmarks with OAuth",
    shortTitle: "Sync X bookmarks",
    description:
      "Connect your X (Twitter) account via official OAuth 2.0 PKCE to automatically sync up to 800 recent bookmarks every 14 days, import X Premium folders, and search across captions, authors, and hashtags.",
    summary:
      "Use X's official OAuth 2.0 PKCE API inside Saves Central to keep your X bookmarks backed up, searchable, and organized into collections—no browser extension required.",
    category: "X (Twitter)",
    readingTime: "3 min read",
    publishedAt: "2026-12-11",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "sync X bookmarks",
      "search Twitter bookmarks",
      "X bookmarks organizer",
      "Twitter bookmark folders free",
      "X OAuth 2.0 bookmarks backup",
    ],
    steps: [
      {
        title: "Open Import & sync and pick X",
        body: "Sign in to Saves Central, open Import & sync, and choose the X tab.",
      },
      {
        title: "Authorize with official OAuth 2.0 PKCE",
        body: "Click Connect X account and approve read-only bookmark scopes (bookmark.read, tweet.read, users.read, offline.access). Saves Central never asks for your X password or write permissions.",
      },
      {
        title: "Let initial sync import your recent bookmarks and folders",
        body: "Saves Central fetches up to X's API limit of 800 most recent bookmarks, pulls X Premium bookmark folders when available, and routes unfoldered bookmarks into Other.",
      },
      {
        title: "Stay fresh automatically every 14 days",
        body: "A background sync refreshes your archive every 14 days automatically, and you can trigger a manual Sync now once every 24 hours whenever you want immediate updates.",
      },
    ],
    sections: [
      {
        heading: "Works for both free X accounts and X Premium",
        paragraphs: [
          "X restricts native Bookmark Folders to X Premium subscribers, leaving free accounts with a single unorganized bookmark feed. In Saves Central, X Premium folders import automatically, and free-account bookmarks land in Other where you can create custom collections and organize them in bulk.",
        ],
      },
      {
        heading: "Security, token encryption, and disconnecting",
        paragraphs: [
          "Your OAuth access and refresh tokens are encrypted at rest with AES-256-GCM before being written to PostgreSQL. You can disconnect your X account at any time from Import & sync; disconnecting revokes stored tokens while keeping your previously synced bookmarks readable in your library.",
        ],
        bullets: [
          "Read-only X scopes—Saves Central never posts, likes, or modifies your X account",
          "Supports long-form Note Tweets, media previews, authors, and deduplicated hashtags",
          "Accent-insensitive full search across captions, handles, tags, and collection names",
        ],
      },
    ],
    faqs: [
      {
        question: "Why does initial X sync import up to 800 bookmarks?",
        answer:
          "X's official Bookmarks API v2 returns up to the 800 most recent bookmarks per account. Once connected, Saves Central keeps every previously synced bookmark in your archive even as you add newer bookmarks over time.",
      },
      {
        question: "What happens if I disconnect my X account?",
        answer:
          "Disconnecting clears your encrypted OAuth tokens and stops scheduled refreshes, while preserving all bookmarks and custom collections already saved in your Saves Central library.",
      },
    ],
    ctaLabel: "Connect X & sync bookmarks",
    ctaHref: "/library?view=import&platform=x",
  },
  {
    slug: "organize-social-media-saves",
    title: "How to Organize Instagram Saves & X Bookmarks in One Searchable Library",
    shortTitle: "Organize social saves",
    description:
      "Unify saved Instagram posts, Reels, and X bookmarks into one private archive with cross-platform accent-insensitive search, custom collections, and safe Other triage.",
    summary:
      "Stop losing saved recipes, references, and threads across separate social feeds. Learn how All Saves, custom collections, and the Other triage workflow keep your archive calm and searchable.",
    category: "Workflow",
    readingTime: "3 min read",
    publishedAt: "2026-12-11",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "organize social media saves",
      "cross platform bookmark manager",
      "search Instagram and X saves together",
      "organize Instagram Reels collections",
      "social media archive out of the feed",
    ],
    sections: [
      {
        heading: "One search bar for Instagram and X",
        paragraphs: [
          "Most people save design references on Instagram and technical threads on X, then forget which app holds what. Saves Central's All Saves view unifies both platforms behind a single search bar covering captions, titles, creators, handles, hashtags, and collection names.",
          "Search ignores letter case and accents automatically—typing 'cafe' matches 'Café' and 'resume' matches 'résumé'—so you find posts even when you do not type diacritics.",
        ],
      },
      {
        heading: "Sort Other saves without breaking imported collections",
        paragraphs: [
          "Exported Instagram collections and synced X Premium folders stay protected from accidental renames or deletions so your source structure always stays trustworthy. Everything outside a collection lands in Other.",
          "Inside Settings → Instagram or Settings → X, you can create custom collections, pick a destination per row or in bulk, undo a move back to Other in one click, and filter mixed collections by Imported vs Added items.",
        ],
        bullets: [
          "Press / to jump straight to search in All Saves and use Left/Right arrows to step through posts",
          "Explicit per-row and bulk Move selectors prevent accidental one-click misfires",
          "Custom collections survive future Instagram re-imports and 14-day X syncs",
        ],
      },
    ],
    faqs: [
      {
        question: "Will organizing posts in Saves Central change my Instagram or X account?",
        answer:
          "No. Custom collections and moves happen privately inside Saves Central. Your Instagram and X accounts are never modified.",
      },
      {
        question: "What happens if I delete a custom collection?",
        answer:
          "Deleting a custom collection removes the custom label and safely returns any posts with no other collection back to Other—no saved posts are deleted.",
      },
    ],
    ctaLabel: "Open your library",
    ctaHref: "/library",
  },
];

export function getGuideBySlug(slug: string): GuideEntry | undefined {
  return PUBLIC_GUIDES.find((guide) => guide.slug === slug);
}

/**
 * Serializes a JSON-LD object safely for inline `<script type="application/ld+json">` injection
 * by escaping `<` so untrusted/future strings can never prematurely terminate the script tag.
 */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * Builds the root landing-page `@graph` structured data combining Organization, WebSite,
 * SoftwareApplication, HowTo, and FAQPage schemas.
 */
export function buildLandingJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/logo/saves-central-logo.png`,
        },
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        inLanguage: "en-US",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_NAME,
        url: SITE_URL,
        applicationCategory: "ProductivityApplication",
        operatingSystem: "Web",
        inLanguage: "en-US",
        description: SITE_DESCRIPTION,
        publisher: { "@id": `${SITE_URL}/#organization` },
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        featureList: [
          "Import Instagram saved_posts.json and saved_collections.json exports without browser extensions",
          "Automatic mojibake caption repair for Instagram JSON exports",
          "Sync X (Twitter) bookmarks via official OAuth 2.0 PKCE with 14-day auto-refresh",
          "X Premium bookmark folder sync and custom collections for free X accounts",
          "Unified cross-platform accent-insensitive search across captions, authors, hashtags, and collections",
          "Private per-user library with signed HTTP-only session cookies and full account deletion",
        ],
      },
      {
        "@type": "HowTo",
        "@id": `${SITE_URL}/#howto`,
        name: "How to organize Instagram saves and X bookmarks with Saves Central",
        description:
          "Collect your Instagram JSON exports and X OAuth bookmarks into one private, searchable library in three steps.",
        step: [
          {
            "@type": "HowToStep",
            position: 1,
            name: "Connect or export your saves",
            text: "Connect X directly with OAuth 2.0 PKCE or upload your Instagram JSON export (saved_posts.json and saved_collections.json).",
          },
          {
            "@type": "HowToStep",
            position: 2,
            name: "Keep your archive fresh",
            text: "X bookmarks auto-sync every 14 days with on-demand manual refreshes, while Instagram JSON snapshots re-import cleanly without duplicates.",
          },
          {
            "@type": "HowToStep",
            position: 3,
            name: "Browse and sort in one place",
            text: "Search across platforms, step through posts, Reels, and bookmarks by collection out of the feed, and organize saves from Other into custom collections.",
          },
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: LANDING_FAQS.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: faq.answer,
          },
        })),
      },
    ],
  };
}

/**
 * Builds structured data (`Article`, optional `HowTo`, `FAQPage`, `BreadcrumbList`) for a public guide.
 */
export function buildGuideJsonLd(guide: GuideEntry): Record<string, unknown> {
  const url = `${SITE_URL}/guides/${guide.slug}`;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumbs`,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        {
          "@type": "ListItem",
          position: 2,
          name: "Guides",
          item: `${SITE_URL}/guides`,
        },
        { "@type": "ListItem", position: 3, name: guide.shortTitle, item: url },
      ],
    },
    {
      "@type": "Article",
      "@id": `${url}#article`,
      headline: guide.title,
      description: guide.description,
      url,
      datePublished: guide.publishedAt,
      dateModified: guide.updatedAt,
      inLanguage: "en-US",
      keywords: guide.keywords.join(", "),
      author: { "@id": `${SITE_URL}/#organization`, "@type": "Organization", name: SITE_NAME },
      publisher: {
        "@type": "Organization",
        name: SITE_NAME,
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/logo/saves-central-logo.png`,
        },
      },
      mainEntityOfPage: { "@type": "WebPage", "@id": url },
    },
  ];

  if (guide.steps && guide.steps.length > 0) {
    graph.push({
      "@type": "HowTo",
      "@id": `${url}#howto`,
      name: guide.title,
      description: guide.description,
      step: guide.steps.map((step, index) => ({
        "@type": "HowToStep",
        position: index + 1,
        name: step.title,
        text: step.body,
      })),
    });
  }

  if (guide.faqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      mainEntity: guide.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: faq.answer,
        },
      })),
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

/** Helper for private or auth routes that should stay out of search engine indexes. */
export function createNoIndexMetadata(
  title: string,
  description: string,
  options?: { follow?: boolean },
): Metadata {
  return {
    title,
    description,
    robots: {
      index: false,
      follow: options?.follow ?? false,
      googleBot: {
        index: false,
        follow: options?.follow ?? false,
      },
    },
  };
}
