import type { Metadata } from "next";
import { PLATFORM_GUIDE_VIDEOS, type GuideVideoSpec } from "./guide-videos";

function resolveSiteUrl(): string {
  const fallback =
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://saves-central.xyz";
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) {
    return fallback;
  }
  try {
    // Always normalize to the bare origin (`scheme://host[:port]`) so an
    // accidental path suffix in NEXT_PUBLIC_SITE_URL (such as an OAuth
    // callback path) can never corrupt canonical, og:image, or sitemap URLs.
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
  } catch {
    // Fall back when NEXT_PUBLIC_SITE_URL is malformed.
  }
  return fallback;
}

export const SITE_URL = resolveSiteUrl();

export const SITE_NAME = "Saves Central";
export const SITE_TITLE_DEFAULT =
  "Saves Central — Save & Search Instagram, X, YouTube, Pinterest & TikTok";
export const SITE_DESCRIPTION =
  "A fast, private library for your Instagram saved posts, Reels, X (Twitter) bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites. Import official exports, sync X via OAuth 2.0, search across platforms with keyword or AI search, and organize custom collections out of the feed.";

export const SITE_KEYWORDS = [
  "Saves Central",
  "Instagram saved posts viewer",
  "export Instagram saved posts JSON",
  "Instagram Reels archive",
  "X bookmarks manager",
  "Twitter bookmarks sync",
  "search X bookmarks",
  "export YouTube Watch Later playlists",
  "YouTube Google Takeout playlists CSV",
  "export Pinterest pins HTML",
  "Pinterest data request pins viewer",
  "TikTok Favorite Videos JSON export",
  "import TikTok favorites",
  "organize TikTok favorite videos",
  "social media bookmark manager",
  "organize Instagram collections",
  "private social saves library",
] as const;

export const SITE_UPDATED_AT = "2026-12-26";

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
  category: "Instagram" | "X (Twitter)" | "YouTube" | "Pinterest" | "Workflow";
  readingTime: string;
  publishedAt: string;
  updatedAt: string;
  keywords: readonly string[];
  video?: GuideVideoSpec;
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
    question: "How does Saves Central import YouTube Watch Later and playlists?",
    answer:
      "Download your YouTube playlists from Google Takeout (Takeout/YouTube and YouTube Music/playlists/) and upload playlists.csv alongside any *-videos.csv files like Watch later-videos.csv. Saves Central deduplicates videos across playlists, fetches video titles and channel names automatically via YouTube oEmbed, and embeds a privacy-enhanced player.",
  },
  {
    question: "How does Saves Central import Pinterest pins and boards?",
    answer:
      "Request your full data archive from Pinterest Settings → Privacy and data (Pinterest exports your entire account without category checkboxes), unzip the downloaded pinterest folder, open pins/, and upload the HTML file(s) such as 0001.html. Saves Central maps every board into a collection, renders pin images directly, strips export IP addresses, and preserves every pin with subtle badges for secret or unavailable pins.",
  },
  {
    question: "How does Saves Central import TikTok favorites?",
    answer:
      "In TikTok, go to Settings and privacy → Account → Download your data, request the archive in JSON format, then upload user_data_tiktok.json. Saves Central imports Favorite Videos and your Favorite Collection names. TikTok does not include video-to-collection assignments in its export, so imported favorites start in Other and you can move them into those collections.",
  },
  {
    question: "What is the Other collection in Saves Central?",
    answer:
      "Other holds saved Instagram posts, X bookmarks, YouTube videos, Pinterest pins, and TikTok favorites that are not assigned to a collection, playlist, or board. You can browse Other directly in your library or organize items from Other into collections under Settings.",
  },
  {
    question: "Does Saves Central work with free X accounts or only X Premium?",
    answer:
      "Saves Central works with both free X accounts and X Premium—and X OAuth bookmark sync with 14-day auto-refresh is included on the Free plan. X Premium bookmark folders import automatically as collections, while bookmarks from free accounts land in Other where you can organize them into custom collections (up to 5 on Free, unlimited on Pro).",
  },
  {
    question: "What is included in Saves Central Free vs. Pro ($9/month)?",
    answer:
      "Saves Central Free ($0 forever) includes unlimited archive imports (Instagram, YouTube, Pinterest, TikTok), X OAuth bookmark sync with 14-day auto-refresh, instant keyword search across all saves, 10 Gemini AI searches per month, and up to 5 manual collections. Saves Central Pro ($9/month) unlocks 200 Gemini AI searches per month, native Mobile Share Sheet saving on iOS and Android, MCP server access for AI assistants, and unlimited manual collections. Early supporters who joined before billing launched receive 1 year of Pro free.",
  },
  {
    question: "How does billing work across web, iOS, and Android?",
    answer:
      "Web subscriptions are processed by Polar (supporting major cards, Apple Pay, and Google Pay) with self-serve invoice and cancellation management in Settings → Billing. Mobile subscriptions are billed natively through the Apple App Store or Google Play, and Pro entitlements automatically stay synced across all your devices with double-billing protection.",
  },
  {
    question:
      "Can I search across Instagram, X, YouTube, Pinterest, and TikTok at once?",
    answer:
      "Yes. All Saves lets you search across your Instagram saves, X bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites together—matching captions, titles, creator names, handles, hashtags, and collection or board names. Switch between instant case- and accent-insensitive keyword search (so 'cafe' matches 'Café') and context-aware AI search when you want to ask natural-language questions across your library.",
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
    video: PLATFORM_GUIDE_VIDEOS.instagram,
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
    slug: "export-youtube-playlists",
    title:
      "How to Export & Organize YouTube Watch Later & Playlists (Google Takeout CSV Guide)",
    shortTitle: "Export YouTube playlists",
    description:
      "Step-by-step instructions to export Watch later-videos.csv, custom playlist CSVs, and playlists.csv from Google Takeout and watch, search, and organize them privately in Saves Central.",
    summary:
      "Download your YouTube playlists from Google Takeout as CSV files, upload them into Saves Central, and get automatic video titles, channel names, thumbnails, privacy-enhanced playback, and cross-platform search.",
    category: "YouTube",
    readingTime: "3 min read",
    publishedAt: "2026-12-20",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "export YouTube Watch Later",
      "YouTube Google Takeout playlists CSV",
      "Watch later-videos.csv viewer",
      "search YouTube Watch Later playlist",
      "organize YouTube playlists",
    ],
    video: PLATFORM_GUIDE_VIDEOS.youtube,
    steps: [
      {
        title: "Open Google Takeout and select only YouTube",
        body: "Visit takeout.google.com, click Deselect all, scroll to the bottom, and check YouTube and YouTube Music.",
      },
      {
        title: "Limit the export to playlists for a fast download",
        body: "Click All YouTube data included, choose Deselect all, check only playlists, click OK, and create your export. Selecting only playlists keeps the archive tiny and ready in minutes.",
      },
      {
        title: "Find your CSV files inside the unzipped Takeout folder",
        body: "Unzip the download and open Takeout/YouTube and YouTube Music/playlists/. You will see playlists.csv (playlist metadata) plus one *-videos.csv file per playlist (such as Watch later-videos.csv).",
      },
      {
        title: "Upload your CSV files into Saves Central",
        body: "Open Import & sync in Saves Central, pick YouTube, and drop playlists.csv together with any *-videos.csv files you want. Saves Central deduplicates shared videos, enriches titles and channel names automatically, and keeps every playlist searchable alongside Instagram and X.",
      },
    ],
    sections: [
      {
        heading:
          "How Saves Central turns raw Takeout Video IDs into a searchable video library",
        paragraphs: [
          "Google Takeout playlist CSVs intentionally store only two columns: Video ID and Playlist Video Creation Timestamp—no video titles, channel names, or thumbnails. Browsing a raw CSV in a spreadsheet makes it nearly impossible to remember what any saved video is about.",
          "When you upload your Takeout CSVs to Saves Central, the backend automatically enriches newly imported videos with titles, channel names, and thumbnails via YouTube's public oEmbed endpoint without requiring your Google password or OAuth permissions. Private or deleted videos still import cleanly with their canonical watch URL so nothing gets lost.",
        ],
        bullets: [
          "Uploads playlists.csv plus any combination of *-videos.csv files (even Watch later-videos.csv on its own)",
          "Deduplicates videos that appear in multiple playlists while preserving the newest save timestamp",
          "Re-importing later merges new playlists and skips already-titled videos for fast updates",
          "Privacy-enhanced YouTube player (youtube-nocookie.com) inside the YouTube library and All Saves preview modal",
        ],
      },
      {
        heading: "Search and organize Watch Later out of the algorithm",
        paragraphs: [
          "YouTube's Watch Later list quickly turns into an endless backlog surrounded by recommendation feeds. Inside Saves Central, every imported playlist becomes a browsable collection—and every video title, channel name, and playlist name is immediately searchable in All Saves using both instant keyword search and context-aware AI search.",
        ],
      },
    ],
    faqs: [
      {
        question: "Do I have to upload playlists.csv or can I upload just Watch later-videos.csv?",
        answer:
          "You can upload either. Uploading playlists.csv alongside your *-videos.csv files attaches exact playlist titles, visibility, and update timestamps, while uploading Watch later-videos.csv by itself derives the playlist name automatically from the filename.",
      },
      {
        question: "What happens if a video in my Watch Later export was deleted or made private?",
        answer:
          "Saves Central still imports the video record with its canonical YouTube URL and timestamp instead of failing the upload, gracefully skipping metadata enrichment when YouTube oEmbed reports a video is unavailable.",
      },
    ],
    ctaLabel: "Import YouTube playlists",
    ctaHref: "/library?view=import&platform=youtube",
  },
  {
    slug: "export-pinterest-pins",
    title:
      "How to Export & Organize Pinterest Pins and Boards (Privacy Data Archive Guide)",
    shortTitle: "Export Pinterest pins",
    description:
      "Step-by-step instructions to request your Pinterest data archive, unzip the pinterest folder, and import the HTML file(s) from pins/ into Saves Central with direct images, boards, and cross-platform search.",
    summary:
      "Request your official Pinterest privacy export, unzip the pinterest folder, and upload the numbered HTML file(s) from pins/ (like 0001.html) into Saves Central to browse every board and search your pins out of the feed.",
    category: "Pinterest",
    readingTime: "3 min read",
    publishedAt: "2026-12-20",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "export Pinterest pins",
      "Pinterest data request HTML",
      "Pinterest Subject Access Request pins",
      "import Pinterest boards",
      "search Pinterest pins across platforms",
    ],
    video: PLATFORM_GUIDE_VIDEOS.pinterest,
    steps: [
      {
        title: "Request your data archive from Pinterest",
        body: "Open Pinterest Settings → Privacy and data and click Request your data. Unlike Google Takeout, Pinterest does not provide an option to deselect specific data categories—you simply request your full account archive.",
      },
      {
        title: "Download and unzip the pinterest folder",
        body: "When Pinterest emails your download link, download the ZIP file and unzip it. Inside the extracted pinterest folder you will find a pins folder alongside other account folders.",
      },
      {
        title: "Locate the numbered HTML file(s) inside pins/",
        body: "Open pinterest/pins/. Your saved pins live in numbered HTML files starting with 0001.html (and 0002.html, 0003.html, etc. if you have many pins). You only need these HTML files—you do not need to upload the rest of the archive.",
      },
      {
        title: "Import the HTML file(s) into Saves Central",
        body: "Open Import & sync in Saves Central, pick Pinterest, and drop 0001.html (plus any additional numbered files from pins/). Saves Central imports every board, renders pin images directly from Pinterest’s CDN, strips export IP addresses automatically, and makes titles, details, hashtags, and boards searchable with keyword and AI search.",
      },
    ],
    sections: [
      {
        heading: "What Saves Central extracts from your Pinterest pins HTML",
        paragraphs: [
          "Pinterest’s Subject Access Request HTML file stores every saved pin with its pin ID, board name, title, description, hashtags, Story Pin media slides, external source link, and save timestamp—plus an image hash that maps directly to Pinterest’s image CDN.",
          "Saves Central parses all uploaded pages together, deduplicates pins across files, maps each board into a browsable collection (and places any board-less pins into Other), and explicitly strips the IP Address field from Pinterest’s export so it is never stored.",
        ],
        bullets: [
          "Direct high-resolution i.pinimg.com image rendering with multi-slide Story Pin navigation",
          "Imports every pin without dropping secret boards or pins that are no longer live, displaying subtle Secret and Unavailable badges",
          "Preserves external source links (Canonical Link) alongside direct links back to Pinterest",
          "Re-importing newer exports merges new pins and boards while keeping your custom collections intact",
        ],
      },
      {
        heading: "Browse your boards calmly and search across every platform",
        paragraphs: [
          "Pinterest’s home feed is built around endless visual discovery, making it easy to get distracted when you just want a saved UI reference, outfit idea, or room design. Inside Saves Central, your boards live alongside your Instagram saves, X bookmarks, and YouTube playlists—ready for instant keyword or Gemini AI search.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can I select only pins when requesting my data from Pinterest?",
        answer:
          "No—Pinterest’s data request tool exports your full account archive without per-category checkboxes. Once you unzip the downloaded pinterest folder, open the pins/ subfolder and upload just the HTML file(s) inside it (such as 0001.html).",
      },
      {
        question: "What if my pins/ folder has multiple HTML files like 0001.html and 0002.html?",
        answer:
          "Select all of the numbered HTML files from pins/ and drop them into the Pinterest uploader together. Saves Central parses them in one batch and deduplicates pins automatically.",
      },
      {
        question: "Are secret pins or deleted pins skipped during import?",
        answer:
          "No. Saves Central imports every pin from your export and displays subtle Secret or Unavailable badges when Pinterest marks a pin as private or no longer live.",
      },
    ],
    ctaLabel: "Import Pinterest pins",
    ctaHref: "/library?view=import&platform=pinterest",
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
        operatingSystem: "Web, iOS, Android",
        inLanguage: "en-US",
        description: SITE_DESCRIPTION,
        publisher: { "@id": `${SITE_URL}/#organization` },
        offers: [
          {
            "@type": "Offer",
            name: "Saves Central Free",
            price: "0",
            priceCurrency: "USD",
            description:
              "Unlimited archive imports (Instagram, YouTube, Pinterest, TikTok), X OAuth bookmark sync with 14-day auto-refresh, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections.",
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
              "Everything in Free plus 200 Gemini AI searches/month, native Mobile Share Sheet saving on iOS & Android, MCP server access for AI assistants, and unlimited manual collections.",
          },
        ],
        featureList: [
          "Import Instagram saved_posts.json and saved_collections.json exports without browser extensions",
          "Automatic mojibake caption repair for Instagram JSON exports",
          "Sync X (Twitter) bookmarks via official OAuth 2.0 PKCE with 14-day auto-refresh (included free)",
          "Import YouTube Google Takeout playlist CSVs (Watch later & custom playlists) with automatic title/channel enrichment and privacy-enhanced embeds",
          "Import Pinterest privacy archive pins HTML files with direct image rendering, Story Pin slides, boards, and automatic IP address stripping",
          "Import TikTok Favorite Videos JSON exports with collection names ready to organize",
          "Unified cross-platform accent-insensitive keyword search and Gemini AI search (10/month on Free, 200/month on Pro)",
          "Native iOS and Android Mobile Share Sheet saving and MCP server access for AI assistants on Pro",
          "Private per-user library with signed HTTP-only session cookies and full account deletion",
        ],
      },
      {
        "@type": "HowTo",
        "@id": `${SITE_URL}/#howto`,
        name: "How to organize Instagram, X, YouTube, and Pinterest saves with Saves Central",
        description:
          "Collect your Instagram JSON exports, X OAuth bookmarks, YouTube playlists, and Pinterest pins into one private, searchable library in three steps.",
        step: [
          {
            "@type": "HowToStep",
            position: 1,
            name: "Connect or export your saves",
            text: "Connect X directly with OAuth 2.0 PKCE, upload Instagram JSON exports (saved_posts.json and saved_collections.json), upload YouTube Google Takeout playlist CSVs, or import your Pinterest pins HTML archive.",
          },
          {
            "@type": "HowToStep",
            position: 2,
            name: "Keep your archive fresh",
            text: "X bookmarks auto-sync every 14 days with on-demand manual refreshes, while Instagram, YouTube, and Pinterest exports re-import cleanly without duplicates.",
          },
          {
            "@type": "HowToStep",
            position: 3,
            name: "Browse and sort in one place",
            text: "Search across all platforms with keyword or AI search, step through posts, Reels, bookmarks, YouTube videos, and Pinterest boards out of the feed, and organize saves from Other into custom collections.",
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

  if (guide.video) {
    graph.push({
      "@type": "VideoObject",
      "@id": `${url}#video`,
      name: guide.video.title,
      description: guide.video.caption,
      contentUrl: `${SITE_URL}${guide.video.src}`,
      uploadDate: guide.updatedAt,
      duration: guide.video.isoDuration,
      thumbnailUrl: `${SITE_URL}/opengraph-image`,
      inLanguage: "en-US",
      publisher: { "@id": `${SITE_URL}/#organization` },
    });
  }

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
