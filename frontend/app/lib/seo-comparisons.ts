import {
  SITE_NAME,
  SITE_UPDATED_AT,
  SITE_URL,
  type FaqEntry,
} from "./seo";

/** A single row in the side-by-side feature comparison table. */
export interface ComparisonRow {
  feature: string;
  savesCentral: string;
  competitor: string;
}

/** Structured decision guidance block showing when each product is the stronger fit. */
export interface ComparisonDecisionSection {
  heading: string;
  intro: string;
  bullets: readonly string[];
}

/** Optional migration and workflow guidance linking out to step-by-step platform guides. */
export interface ComparisonGuideBridge {
  heading: string;
  paragraphs: readonly string[];
  relatedGuideSlugs: readonly string[];
}

/** Complete data contract for a statically prerendered `/alternatives/[slug]` page. */
export interface ComparisonPage {
  slug: string;
  competitorName: string;
  badge: string;
  /** Rendered as the exact HTML `<title>` (kept <= 58 chars). */
  seoTitle: string;
  h1Title: string;
  shortTitle: string;
  /** Rendered as `<meta name="description">` (kept 145-158 chars). */
  description: string;
  summary: string;
  cardSummary: string;
  verdict: string;
  readingTime: string;
  publishedAt: string;
  updatedAt: string;
  keywords: readonly string[];
  ogHighlights: readonly string[];
  comparisonRows: readonly ComparisonRow[];
  chooseSavesCentral: ComparisonDecisionSection;
  chooseCompetitor: ComparisonDecisionSection;
  guideBridge: ComparisonGuideBridge;
  faqs: readonly FaqEntry[];
  ctaHeading: string;
  ctaDescription: string;
  ctaLabel: string;
  ctaHref: string;
}

export const ALTERNATIVES_INDEX_TITLE = "Free Bookmark Manager Alternatives";
export const ALTERNATIVES_INDEX_DESCRIPTION =
  "Compare Saves Central with Raindrop.io, Dewey, MyMind, and Pocket. See how a free library handles Instagram, X, YouTube, Pinterest, and TikTok saves.";

/**
 * High-intent, factually balanced comparison pages targeting people looking for a
 * free alternative to general bookmark or single-platform tools for social media saves.
 */
export const COMPARISON_PAGES: readonly ComparisonPage[] = [
  {
    slug: "raindrop-alternative-for-social-media",
    competitorName: "Raindrop.io",
    badge: "vs. Raindrop.io",
    seoTitle: "Free Raindrop.io Alternative for Social Media Saves",
    h1Title: "Free Raindrop.io Alternative for Social Media Saves",
    shortTitle: "Raindrop.io alternative",
    description:
      "Looking for a free Raindrop.io alternative for social saves? Import Instagram, Pinterest & TikTok exports, auto-sync X & YouTube, and search free forever.",
    summary:
      "Raindrop.io is one of the best bookmark managers for web articles, PDFs, and browser tabs. When most of what you save lives inside Instagram Reels, X bookmarks, YouTube playlists, Pinterest boards, and TikTok favorites, Saves Central gives you native imports, auto-sync, and unified search for $0 forever.",
    cardSummary:
      "Raindrop shines for web articles and browser links; Saves Central specializes in importing Instagram, Pinterest, and TikTok archives plus free X and YouTube auto-sync.",
    verdict:
      "Keep Raindrop.io if you primarily save web articles, documentation, and PDFs from a browser. Choose Saves Central if your real backlog lives across Instagram, X, YouTube, Pinterest, and TikTok and you want official archive imports, automatic X and YouTube syncing, native embeds, and free keyword + AI search.",
    readingTime: "4 min read",
    publishedAt: "2026-12-29",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "free Raindrop.io alternative",
      "Raindrop alternative for social media saves",
      "Raindrop.io vs Saves Central",
      "free social media bookmark manager",
      "organize Instagram X YouTube Pinterest TikTok saves",
    ],
    ogHighlights: [
      "$0 Free Forever",
      "Instagram, Pinterest & TikTok Imports",
      "X & YouTube Auto-Sync",
      "Keyword + AI Search",
    ],
    comparisonRows: [
      {
        feature: "Core focus",
        savesCentral:
          "Built specifically for social media saves across Instagram, X, YouTube, Pinterest, and TikTok",
        competitor:
          "General-purpose web bookmark manager for URLs, articles, PDFs, images, and browser tabs",
      },
      {
        feature: "Instagram saved posts & Reels",
        savesCentral:
          "Official Accounts Center JSON importer (saved_posts.json & saved_collections.json) with mojibake caption repair and native embeds",
        competitor:
          "Manual URL saving via browser extension or share sheet; no native Instagram JSON export importer",
      },
      {
        feature: "X (Twitter) bookmarks",
        savesCentral:
          "Official OAuth 2.0 PKCE sync (up to 800 recent bookmarks) with 14-day auto-refresh and X Premium folders included free",
        competitor:
          "Manual link saving per tweet; no built-in X OAuth bookmark sync",
      },
      {
        feature: "YouTube playlists & Watch Later",
        savesCentral:
          "Unlimited public/unlisted playlists auto-sync every 7 days without Google OAuth, plus Watch Later Google Takeout CSV import",
        competitor:
          "Manual video URL saving or RSS workarounds; no native playlist auto-sync or Takeout CSV importer",
      },
      {
        feature: "Pinterest & TikTok archives",
        savesCentral:
          "Dedicated Pinterest pins HTML importer (direct images, Story Pins, boards) and TikTok Favorite Videos JSON importer",
        competitor:
          "Manual link bookmarking only; no bulk archive importers for Pinterest HTML or TikTok JSON",
      },
      {
        feature: "Search & AI discovery",
        savesCentral:
          "Instant case- and accent-insensitive keyword search across all 5 platforms plus 10 free Gemini AI searches/month (200/month on Pro)",
        competitor:
          "Title, tag, and note search on free tier; full-text web page search and AI suggestions require paid Pro plan",
      },
      {
        feature: "Free plan vs. paid tier",
        savesCentral:
          "$0 forever (unlimited archive imports, X & YouTube auto-sync, keyword search, 10 AI searches/mo, 5 manual collections); Pro is $9/month",
        competitor:
          "Generous free tier for web bookmarks and nested folders; paid Pro tier adds full-text search, permanent copies, and AI features",
      },
      {
        feature: "Privacy & account safety",
        savesCentral:
          "No browser scraping or social passwords; official exports, read-only X OAuth with AES-256-GCM encryption, and Pinterest IP stripping",
        competitor:
          "Account-based cloud storage with optional public sharing and browser extensions for clipping web pages",
      },
    ],
    chooseSavesCentral: {
      heading: "When to choose Saves Central over Raindrop.io",
      intro:
        "Social media saves behave differently from normal web links: you already have hundreds or thousands of posts locked inside platform apps, and copying them one URL at a time is unrealistic.",
      bullets: [
        "You want to bulk-import existing Instagram saved posts, Pinterest pins, TikTok favorites, and YouTube Watch Later lists in minutes instead of re-saving links manually.",
        "You want automatic background syncing for X bookmarks (every 14 days via official OAuth 2.0) and unlimited YouTube playlists (every 7 days, no Google OAuth) at $0 forever.",
        "You want to browse Reels, tweets, YouTube videos, and Pinterest boards out of the algorithmic feed with native embeds and one cross-platform search bar.",
        "You want built-in natural-language Gemini AI search included on the free plan (10 searches/month) alongside instant accent-insensitive keyword search.",
      ],
    },
    chooseCompetitor: {
      heading: "When Raindrop.io may fit better",
      intro:
        "Raindrop.io remains an outstanding product for classic web bookmarking and research archives.",
      bullets: [
        "Most of your bookmarks are blog posts, documentation pages, PDFs, or general websites saved from Chrome, Safari, or Firefox.",
        "You rely on deeply nested folders, web page text highlighting, or permanent archived copies of articles that might go offline.",
        "You want public, shareable link collections or team collaboration around web resources.",
      ],
    },
    guideBridge: {
      heading: "Bring your social saves into one library in minutes",
      paragraphs: [
        "Many people actually pair both tools: Raindrop.io for open-web reading and Saves Central for everything saved inside social apps. Because Saves Central uses official platform exports and read-only APIs, you never have to install a scraping extension or hand over social passwords.",
        "Start with whichever platform holds your biggest backlog using our step-by-step setup guides below.",
      ],
      relatedGuideSlugs: [
        "export-instagram-saved-posts",
        "sync-x-bookmarks",
        "export-youtube-playlists",
        "export-pinterest-pins",
        "export-tiktok-favorites",
      ],
    },
    faqs: [
      {
        question: "Is Saves Central really free compared to Raindrop.io?",
        answer:
          "Yes. Saves Central Free is $0 forever and includes unlimited archive imports (Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs), X OAuth 14-day bookmark auto-sync, unlimited YouTube playlist 7-day auto-sync, instant keyword search, 10 Gemini AI searches per month, and up to 5 manual collections. Pro ($9/month) is optional for multiple social accounts per platform (Main + Alt), 200 AI searches/month, mobile Share Sheet saving, unlimited manual collections, and upcoming MCP server access.",
      },
      {
        question: "Why not just save Instagram and TikTok links into Raindrop.io?",
        answer:
          "Saving individual links works for occasional posts, but it cannot bulk-import your existing Instagram saved_posts.json archive, preserve Instagram collections, repair Instagram mojibake captions, parse Pinterest pins HTML files, or auto-sync X bookmarks and YouTube playlists in the background. Saves Central handles all five platforms natively.",
      },
      {
        question: "Can I use Raindrop.io and Saves Central together?",
        answer:
          "Yes. Raindrop.io is ideal for web articles, PDFs, and browser bookmarks, while Saves Central keeps your Instagram, X, YouTube, Pinterest, and TikTok saves synced, searchable, and organized out of the feed.",
      },
      {
        question: "Does Saves Central require a browser extension to import social saves?",
        answer:
          "No. Saves Central works entirely with official platform exports (Instagram JSON, Pinterest HTML, TikTok JSON, YouTube Takeout CSV) and official APIs (X OAuth 2.0 PKCE and YouTube Data API v3 for public or unlisted playlists).",
      },
    ],
    ctaHeading: "Organize your social saves for free",
    ctaDescription:
      "Import Instagram, Pinterest, and TikTok archives and auto-sync X bookmarks and YouTube playlists—$0 forever, no browser extensions required.",
    ctaLabel: "Create free account",
    ctaHref: "/signup",
  },
  {
    slug: "dewey-alternative",
    competitorName: "Dewey",
    badge: "vs. Dewey",
    seoTitle: "Free Dewey Alternative for X Bookmarks & All Saves",
    h1Title: "Free Dewey Alternative for X Bookmarks & All Saves",
    shortTitle: "Dewey alternative",
    description:
      "Compare Saves Central vs Dewey. Get free X OAuth 14-day bookmark sync plus Instagram, YouTube, Pinterest, and TikTok saves in one private, searchable hub.",
    summary:
      "Dewey made organizing X (Twitter) bookmarks popular with folders, tags, and export integrations, mostly on paid plans. Saves Central includes official X OAuth 2.0 bookmark auto-sync free forever—and unifies X with your Instagram, YouTube, Pinterest, and TikTok saves.",
    cardSummary:
      "Dewey centers on paid X/Twitter bookmark workflows; Saves Central includes official X OAuth 14-day auto-sync free alongside Instagram, YouTube, Pinterest, and TikTok.",
    verdict:
      "Choose Dewey if you need deep X-specific export workflows (like Notion sync or custom CSV/Markdown exports) and do not mind a paid subscription. Choose Saves Central if you want free, extension-free X OAuth bookmark syncing alongside all your Instagram, YouTube, Pinterest, and TikTok saves in one calm library.",
    readingTime: "4 min read",
    publishedAt: "2026-12-29",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "free Dewey alternative",
      "Dewey bookmarks alternative",
      "free X bookmarks organizer",
      "Twitter bookmarks manager free",
      "sync X bookmarks without browser extension",
    ],
    ogHighlights: [
      "Free X OAuth 14-Day Sync",
      "No Browser Extension Needed",
      "5 Social Platforms in 1 Hub",
      "10 Free Gemini AI Searches/mo",
    ],
    comparisonRows: [
      {
        feature: "X (Twitter) bookmark sync",
        savesCentral:
          "Official X OAuth 2.0 PKCE API (read-only scopes), up to 800 recent bookmarks, automatic 14-day refresh + 24-hour manual sync, included free",
        competitor:
          "Browser-extension and account-based syncing designed primarily around X bookmarks; ongoing access and advanced tools require paid tiers",
      },
      {
        feature: "Free X accounts vs. X Premium",
        savesCentral:
          "Works with both free X accounts and X Premium; X Premium folders import automatically, while free accounts sort bookmarks into custom collections",
        competitor:
          "Adds folder and tag organization on top of X bookmarks regardless of X Premium status",
      },
      {
        feature: "Browser extension required?",
        savesCentral:
          "No—runs via official OAuth 2.0 PKCE with AES-256-GCM encrypted tokens stored server-side",
        competitor:
          "Relies on a Chrome/browser extension for grabbing and syncing bookmarks from X",
      },
      {
        feature: "Other social platforms supported",
        savesCentral:
          "Instagram saved posts & Reels (JSON), YouTube playlists (7-day auto-sync + Takeout CSV), Pinterest pins (HTML), and TikTok favorites (JSON)",
        competitor:
          "Primarily built for X bookmarks, with secondary clipping support rather than native multi-platform official archive importers",
      },
      {
        feature: "Cross-platform search & AI",
        savesCentral:
          "Instant case- and accent-insensitive keyword search across all 5 platforms + 10 free Gemini AI searches/month (200/month on Pro)",
        competitor:
          "Tag, folder, and keyword filtering centered on your synced bookmark library",
      },
      {
        feature: "Collections & Other triage",
        savesCentral:
          "Imported X Premium folders stay read-only; unfoldered bookmarks land in Other for bulk organizing into up to 5 manual collections on Free (unlimited on Pro)",
        competitor:
          "Custom folders, tags, and personal notes on bookmarks (limits depend on subscription plan)",
      },
      {
        feature: "Pricing",
        savesCentral:
          "$0 forever on Free (including X 14-day OAuth auto-sync); optional Pro plan at $9/month",
        competitor:
          "Paid subscription plans required for full syncing, unlimited organization, and third-party export integrations",
      },
    ],
    chooseSavesCentral: {
      heading: "When to choose Saves Central over Dewey",
      intro:
        "If you save threads on X but also save tutorials on YouTube, Reels on Instagram, designs on Pinterest, and clips on TikTok, paying for a single-platform bookmark tool still leaves four other apps fragmented.",
      bullets: [
        "You want free, official X OAuth 2.0 bookmark syncing every 14 days without installing a browser extension that scrapes your X session.",
        "You want one search bar that searches X bookmarks alongside Instagram, YouTube, Pinterest, and TikTok saves—including natural-language Gemini AI search.",
        "You use a free X account and want a clean way to organize unfoldered bookmarks from Other into custom collections at $0 forever.",
        "You want read-only OAuth scopes with AES-256-GCM token encryption and the ability to disconnect X anytime while keeping your synced archive.",
      ],
    },
    chooseCompetitor: {
      heading: "When Dewey may fit better",
      intro:
        "Dewey has evolved a focused set of productivity integrations tailored to heavy X bookmark users.",
      bullets: [
        "Your workflow revolves almost exclusively around X bookmarks and you want direct export pipelines into Notion, Readwise, or CSV/Markdown files.",
        "You need to pull older bookmarks beyond X's official 800-bookmark API cap via browser-extension scrolling.",
        "You rely on inline personal annotations and multi-tag taxonomy strictly for tweets.",
      ],
    },
    guideBridge: {
      heading: "Connect X in under a minute—then bring in the rest of your saves",
      paragraphs: [
        "Because Saves Central uses X's official OAuth 2.0 PKCE flow with read-only permissions (bookmark.read, tweet.read, users.read, offline.access), connecting takes two clicks and never asks for your X password or write permissions.",
        "Once X is syncing automatically every 14 days, you can optionally link YouTube playlists or drop in your Instagram, Pinterest, and TikTok exports so everything lives in one searchable library.",
      ],
      relatedGuideSlugs: [
        "sync-x-bookmarks",
        "organize-social-media-saves",
        "export-youtube-playlists",
      ],
    },
    faqs: [
      {
        question: "Is X bookmark auto-sync really included on the Saves Central Free plan?",
        answer:
          "Yes. Official X OAuth 2.0 bookmark sync with automatic 14-day refreshes and 24-hour manual refreshes is included on the $0 Free plan—no credit card or browser extension required.",
      },
      {
        question: "How many X bookmarks does Saves Central import?",
        answer:
          "X's official Bookmarks API v2 returns up to your 800 most recent bookmarks on initial sync. Once synced, Saves Central keeps every imported bookmark in your private library even as you bookmark new posts over time.",
      },
      {
        question: "Does Saves Central work if I do not pay for X Premium?",
        answer:
          "Yes. Free X accounts sync all bookmarks into Other inside Saves Central, where you can search them immediately and sort them into custom collections (up to 5 manual collections on Free, unlimited on Pro). If you do have X Premium, your existing X folders import automatically.",
      },
      {
        question: "Can I disconnect X later without losing my saved bookmarks?",
        answer:
          "Yes. Disconnecting X immediately deletes your encrypted OAuth tokens and stops scheduled syncs while keeping all previously synced bookmarks readable and searchable in your library.",
      },
    ],
    ctaHeading: "Sync your X bookmarks free forever",
    ctaDescription:
      "Connect X via official OAuth 2.0 PKCE with 14-day auto-refresh, and bring in Instagram, YouTube, Pinterest, and TikTok whenever you are ready.",
    ctaLabel: "Start free with X sync",
    ctaHref: "/signup",
  },
  {
    slug: "mymind-alternative",
    competitorName: "MyMind",
    badge: "vs. MyMind",
    seoTitle: "Free MyMind Alternative to Organize All Your Saves",
    h1Title: "Free MyMind Alternative to Organize All Your Saves",
    shortTitle: "MyMind alternative",
    description:
      "Need a free MyMind alternative for social media saves? Import official Instagram, X, YouTube, Pinterest, and TikTok saves with collections and AI search.",
    summary:
      "MyMind is a beautifully designed paid workspace for visual notes, images, and web clippings. If what you really need is a free website to gather and search everything you already saved across Instagram, X, YouTube, Pinterest, and TikTok, Saves Central is built specifically for that job.",
    cardSummary:
      "MyMind is a paid visual notes workspace without bulk social export importers; Saves Central is a free hub for all 5 social platforms with collections and Gemini AI search.",
    verdict:
      "Choose MyMind if you want an ad-free visual moodboard for personal notes, colors, PDFs, and web clippings and are happy to pay for a subscription. Choose Saves Central if you want a $0 forever home that bulk-imports and auto-syncs your existing Instagram, X, YouTube, Pinterest, and TikTok saves with structured collections and Gemini AI search.",
    readingTime: "4 min read",
    publishedAt: "2026-12-29",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "free MyMind alternative",
      "MyMind alternative for social media",
      "free website to organize all your saves",
      "MyMind vs Saves Central",
      "AI search for saved social media posts",
    ],
    ogHighlights: [
      "$0 Free Forever Plan",
      "Bulk Social Archive Imports",
      "Structured Collections + Other",
      "Keyword & Gemini AI Search",
    ],
    comparisonRows: [
      {
        feature: "Pricing & free tier",
        savesCentral:
          "$0 forever with unlimited archive imports, X & YouTube auto-sync, instant keyword search, 10 Gemini AI searches/month, and 5 manual collections; optional Pro at $9/month",
        competitor:
          "Paid subscription app (limited free card trial/tier; full visual search, AI features, and unlimited storage require paid plans)",
      },
      {
        feature: "Importing existing social archives",
        savesCentral:
          "Bulk-imports official exports from Instagram (JSON), Pinterest (HTML), TikTok (JSON), and YouTube Watch Later (CSV) without duplicates",
        competitor:
          "Designed around saving items one-by-one via browser extension or mobile share sheet; no native bulk social export importers",
      },
      {
        feature: "Automatic social syncing",
        savesCentral:
          "Official X OAuth 2.0 bookmark sync (every 14 days) and unlimited YouTube playlist auto-sync (every 7 days, no OAuth) included free",
        competitor:
          "No automatic background sync for X bookmarks or YouTube playlists",
      },
      {
        feature: "Organization model",
        savesCentral:
          "Preserves your native collections, boards, and playlists read-only, routes unsorted saves to Other, and lets you organize into custom collections",
        competitor:
          "Folder-free visual stream powered by automatic AI tagging and smart spaces",
      },
      {
        feature: "Search & AI capabilities",
        savesCentral:
          "Instant accent-insensitive keyword search across captions, titles, creators, handles, hashtags, and collections + Gemini AI natural-language search (10/mo Free, 200/mo Pro)",
        competitor:
          "Visual and semantic search across saved images, colors, text notes, and web clippings (advanced AI features on higher paid tiers)",
      },
      {
        feature: "Mobile saving",
        savesCentral:
          "Responsive web library on Free; native iOS & Android Mobile Share Sheet saving included on Pro ($9/month)",
        competitor:
          "Dedicated iOS, Android, and desktop apps with share sheet saving across tiers",
      },
      {
        feature: "Privacy & distraction-free design",
        savesCentral:
          "Private per-user library with no social feeds, no ads, no public profiles, and full account deletion anytime",
        competitor:
          "Private, ad-free personal workspace with no social or sharing features",
      },
    ],
    chooseSavesCentral: {
      heading: "When to choose Saves Central over MyMind",
      intro:
        "MyMind works best when you capture ideas forward from today. Saves Central solves the harder problem first: rescuing the thousands of posts you already saved inside social apps and keeping them organized for free.",
      bullets: [
        "You want a genuinely usable free tier ($0 forever) instead of hitting a card cap or paywall right after signing up.",
        "You already have years of Instagram Reels, Pinterest boards, YouTube playlists, TikTok favorites, and X bookmarks that you want imported cleanly in bulk.",
        "You prefer structured collections, preserved boards/playlists, and a dedicated Other triage inbox rather than a single unstructured visual stream.",
        "You want both instant keyword search (handling accents like 'cafe' -> 'Café') and Gemini AI natural-language search across all five social platforms.",
      ],
    },
    chooseCompetitor: {
      heading: "When MyMind may fit better",
      intro:
        "MyMind has earned a loyal following among designers, writers, and creative directors for good reasons.",
      bullets: [
        "You want a personal scratchpad for quick text notes, color palettes, typography references, books, and screenshots rather than social media archives.",
        "You love a completely folder-free visual collage where AI auto-tags images by color, object, and mood.",
        "You prefer native mobile and browser capture for arbitrary web pages and local images over bulk social platform syncing.",
      ],
    },
    guideBridge: {
      heading: "Turn scattered social saves into a calm, private library",
      paragraphs: [
        "Like MyMind, Saves Central is built to feel quiet and distraction-free—no algorithmic feeds, no public profiles, and no notifications pulling you back into infinite scroll.",
        "Start by syncing your YouTube playlists or X bookmarks, or drop in your Instagram, Pinterest, and TikTok exports to see everything organized in one place.",
      ],
      relatedGuideSlugs: [
        "organize-social-media-saves",
        "export-instagram-saved-posts",
        "export-pinterest-pins",
        "export-tiktok-favorites",
      ],
    },
    faqs: [
      {
        question: "How is Saves Central free if MyMind is a paid subscription?",
        answer:
          "Saves Central offers a permanent $0 Free plan covering unlimited archive imports, X 14-day OAuth sync, YouTube 7-day playlist sync, instant keyword search, 10 Gemini AI searches per month, and up to 5 manual collections. Power users who want multiple social accounts per platform (Main + Alt), 200 AI searches/month, mobile Share Sheet saving, unlimited manual collections, and upcoming MCP server access can upgrade to Pro for $9/month.",
      },
      {
        question: "Does Saves Central have AI search like MyMind?",
        answer:
          "Yes. In addition to instant case- and accent-insensitive keyword search across captions, titles, creators, handles, hashtags, and collection names, Saves Central includes Gemini AI search so you can ask natural-language questions across all five platforms (10 searches/month free, 200/month on Pro).",
      },
      {
        question: "Will Saves Central keep my existing Instagram collections and Pinterest boards?",
        answer:
          "Yes. Exported Instagram collections, Pinterest boards, linked YouTube playlists, and X Premium folders are preserved as clean read-only collections, while uncollected saves land in Other so you can organize them into custom collections without cluttering your source folders.",
      },
      {
        question: "Is my library private like MyMind?",
        answer:
          "Yes. Every Saves Central account is strictly private with per-user database isolation, signed HTTP-only session cookies, no public profiles, and permanent self-serve account deletion under Settings.",
      },
    ],
    ctaHeading: "Build your private saves library for $0",
    ctaDescription:
      "Gather your Instagram, X, YouTube, Pinterest, and TikTok saves into one calm, searchable space with collections and Gemini AI search.",
    ctaLabel: "Try Saves Central free",
    ctaHref: "/signup",
  },
  {
    slug: "pocket-alternative-for-social-saves",
    competitorName: "Pocket",
    badge: "vs. Pocket",
    seoTitle: "Free Pocket Alternative for Social Media Bookmarks",
    h1Title: "Free Pocket Alternative for Social Media Bookmarks",
    shortTitle: "Pocket alternative",
    description:
      "Replacing Pocket for saved social posts? Saves Central organizes Instagram Reels, X bookmarks, YouTube playlists, Pinterest pins, and TikTok free forever.",
    summary:
      "Mozilla shut down Pocket in 2025 after years of serving as the default read-it-later app for web articles. If you are looking for a modern, free home specifically for the social media posts, Reels, threads, playlists, and pins you save every day, Saves Central is built for how people actually save online now.",
    cardSummary:
      "Pocket focused on web articles and shut down; Saves Central is purpose-built for Instagram Reels, X bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites.",
    verdict:
      "If you need a direct reader for long-form news articles and blog posts after Pocket's shutdown, a dedicated read-it-later app like Instapaper or Readwise Reader makes sense. If most of what you actually want to revisit are saved Instagram Reels, X threads, YouTube videos, Pinterest pins, and TikTok favorites, Saves Central gives you a free, purpose-built hub.",
    readingTime: "4 min read",
    publishedAt: "2026-12-29",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "free Pocket alternative",
      "Pocket alternative for social media bookmarks",
      "replacement for Mozilla Pocket",
      "save social media posts for later",
      "organize Reels X bookmarks YouTube playlists",
    ],
    ogHighlights: [
      "Built for Social Media Saves",
      "Native Reels, X & YouTube Embeds",
      "Free Forever ($0)",
      "Keyword + Gemini AI Search",
    ],
    comparisonRows: [
      {
        feature: "Current status",
        savesCentral:
          "Actively developed web library with $0 Free plan and optional $9/month Pro plan (including iOS & Android Share Sheet saving on Pro)",
        competitor:
          "Discontinued by Mozilla in 2025; no longer accepting new saves or ongoing development",
      },
      {
        feature: "Content formats supported",
        savesCentral:
          "Social posts, Instagram Reels & carousels, X threads & Note Tweets, YouTube videos & playlists, Pinterest pins & Story Pins, and TikTok favorites",
        competitor:
          "Optimized for text-heavy web articles and blog posts; social embeds and short-form video feeds were never first-class",
      },
      {
        feature: "Bulk importing social saves",
        savesCentral:
          "Native importers for Instagram JSON, Pinterest pins HTML, TikTok Favorite Videos JSON, and YouTube Watch Later CSV with automatic deduplication",
        competitor:
          "Required saving links individually via browser button or mobile share sheet",
      },
      {
        feature: "Automatic background sync",
        savesCentral:
          "X OAuth 2.0 bookmarks auto-sync every 14 days and unlimited public/unlisted YouTube playlists auto-sync every 7 days—free forever",
        competitor:
          "No native X bookmark sync or YouTube playlist auto-sync",
      },
      {
        feature: "Search across everything",
        savesCentral:
          "Unified All Saves search across 5 platforms with instant accent-insensitive keyword search + 10 free Gemini AI searches/month (200/mo on Pro)",
        competitor:
          "Basic title/URL search on free tier; full-text article search required paid Pocket Premium",
      },
      {
        feature: "Browsing experience",
        savesCentral:
          "Calm, out-of-the-feed viewer with privacy-enhanced YouTube embeds, direct Pinterest images, keyboard navigation, and zero algorithmic recommendations",
        competitor:
          "Clean reader view for text articles, paired with a Discover recommendation feed",
      },
      {
        feature: "Pricing",
        savesCentral:
          "$0 forever on Free; $9/month optional Pro for multiple social accounts per platform (Main + Alt), 200 AI searches/mo, native Mobile Share Sheet saving, unlimited manual collections, and upcoming MCP access",
        competitor:
          "Previously freemium with Pocket Premium subscription before shutdown",
      },
    ],
    chooseSavesCentral: {
      heading: "When Saves Central is the right Pocket replacement",
      intro:
        "Most of what people bookmark today is no longer a 2,000-word blog post—it is a cooking Reel on Instagram, a technical breakdown on X, a tutorial in a YouTube playlist, a design pin on Pinterest, or a travel tip on TikTok.",
      bullets: [
        "You want a permanent, free ($0) home for saved social posts instead of dumping links into a text-only article reader where embeds break.",
        "You want to pull in your existing backlog from Instagram, Pinterest, TikTok, and YouTube Watch Later automatically instead of starting from zero.",
        "You want X bookmarks (14-day OAuth sync) and unlimited YouTube playlists (7-day sync, no Google OAuth) to stay up to date automatically.",
        "You want to revisit saved posts out of the algorithmic feed with instant keyword search and Gemini AI search across every platform at once.",
      ],
    },
    chooseCompetitor: {
      heading: "When a dedicated read-it-later article app fits better",
      intro:
        "Because Pocket has shut down, your best replacement depends on what you actually save most often.",
      bullets: [
        "You mainly save long-form journalism, essays, newsletters, and blog posts and want an offline distraction-free text reader with text-to-speech.",
        "You need EPUB/PDF annotation, margin highlights, or Kindle delivery—tools like Instapaper, Omnivore self-hosted forks, or Readwise Reader focus specifically on long-form reading.",
        "You want to import an existing Pocket HTML/CSV export of web articles into an article reader alongside using Saves Central for your social saves.",
      ],
    },
    guideBridge: {
      heading: "Move your social bookmarks out of the feed today",
      paragraphs: [
        "You do not have to abandon your existing social bookmarks when switching tools. Saves Central connects directly to X via official OAuth 2.0, links unlimited public or unlisted YouTube playlists in seconds, and imports official exports from Instagram, Pinterest, and TikTok cleanly.",
        "Pick your primary social platform below to follow a 3-minute setup walkthrough.",
      ],
      relatedGuideSlugs: [
        "export-youtube-playlists",
        "sync-x-bookmarks",
        "export-instagram-saved-posts",
        "export-pinterest-pins",
        "export-tiktok-favorites",
      ],
    },
    faqs: [
      {
        question: "Why did people look for a Pocket alternative for social media bookmarks?",
        answer:
          "Mozilla discontinued Pocket in 2025, and even before its shutdown, Pocket was designed for long-form web articles rather than Instagram Reels, X bookmarks, YouTube playlists, Pinterest pins, or TikTok favorites. Saves Central fills that gap with native social imports, automatic syncing, and unified search.",
      },
      {
        question: "Is Saves Central free forever after switching from Pocket?",
        answer:
          "Yes. Saves Central Free is $0 forever and includes unlimited archive imports (Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs), X 14-day OAuth bookmark auto-sync, unlimited YouTube playlist 7-day auto-sync, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections.",
      },
      {
        question: "Can I watch saved YouTube videos and browse Reels without algorithmic feeds?",
        answer:
          "Yes. Saves Central plays linked YouTube videos inside privacy-enhanced youtube-nocookie.com embeds, renders Pinterest pin images directly, and displays Instagram, X, and TikTok saves inside a calm, private library with no recommendation feed.",
      },
      {
        question: "Can I save posts on mobile like I used to with Pocket?",
        answer:
          "You can browse, search, and manage your library from any mobile browser on the Free plan, and Saves Central Pro ($9/month) adds native Mobile Share Sheet saving on both iOS and Android alongside 200 Gemini AI searches/month and unlimited manual collections.",
      },
    ],
    ctaHeading: "Give your social saves a permanent home",
    ctaDescription:
      "Start free with Instagram, X, YouTube, Pinterest, and TikTok in one private, searchable library—$0 forever.",
    ctaLabel: "Create your free library",
    ctaHref: "/signup",
  },
];

export function getComparisonBySlug(slug: string): ComparisonPage | undefined {
  return COMPARISON_PAGES.find((page) => page.slug === slug);
}

/**
 * Builds rich `@graph` JSON-LD structured data (`BreadcrumbList`, `WebPage`,
 * `SoftwareApplication`, and `FAQPage`) for each `/alternatives/[slug]` page.
 */
export function buildComparisonJsonLd(
  page: ComparisonPage,
): Record<string, unknown> {
  const url = `${SITE_URL}/alternatives/${page.slug}`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumbs`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
          {
            "@type": "ListItem",
            position: 2,
            name: "Alternatives",
            item: `${SITE_URL}/alternatives`,
          },
          {
            "@type": "ListItem",
            position: 3,
            name: page.shortTitle,
            item: url,
          },
        ],
      },
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: page.seoTitle,
        description: page.description,
        datePublished: page.publishedAt,
        dateModified: page.updatedAt,
        inLanguage: "en-US",
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#app` },
        breadcrumb: { "@id": `${url}#breadcrumbs` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_NAME,
        url: SITE_URL,
        applicationCategory: "ProductivityApplication",
        operatingSystem: "Web, iOS, Android",
        isAccessibleForFree: true,
        inLanguage: "en-US",
        description:
          "Free private library to import, sync, organize, and search Instagram saved posts, X bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites.",
        offers: [
          {
            "@type": "Offer",
            name: "Saves Central Free",
            price: "0",
            priceCurrency: "USD",
            description:
              "Unlimited archive imports (Instagram, Pinterest, TikTok, YouTube Watch Later CSVs), X OAuth 14-day bookmark auto-sync, unlimited YouTube playlist 7-day auto-sync, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections.",
          },
          {
            "@type": "Offer",
            name: "Saves Central Pro",
            price: "9",
            priceCurrency: "USD",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: "9",
              priceCurrency: "USD",
              billingDuration: 1,
              unitCode: "MON",
            },
            description:
              "Everything in Free plus multiple social accounts per platform (Main + Alt), 200 Gemini AI searches/month, native iOS & Android Mobile Share Sheet saving, unlimited manual collections, and upcoming MCP server access.",
          },
        ],
        featureList: [
          "Import Instagram saved_posts.json and saved_collections.json with automatic mojibake caption repair",
          "Sync X (Twitter) bookmarks via official OAuth 2.0 PKCE with 14-day auto-refresh included free",
          "Auto-sync unlimited public or unlisted YouTube playlists every 7 days without Google OAuth, plus Watch Later Google Takeout CSV import",
          "Import Pinterest privacy archive pins HTML with direct image rendering, Story Pin slides, boards, and IP stripping",
          "Import TikTok Favorite Videos JSON exports with collection names",
          "Instant accent-insensitive keyword search and Gemini AI search across all 5 platforms",
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${url}#faq`,
        mainEntity: page.faqs.map((faq) => ({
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
