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
  "Saves Central — Free Website to Organize All Your Saves";
export const SITE_DESCRIPTION =
  "Free website to organize all your saves across Instagram, X, YouTube, Pinterest & TikTok in one private, searchable library with instant keyword & AI search.";

export const SITE_KEYWORDS = [
  "Saves Central",
  "free website to organize all my saves",
  "free website to organise all my saves",
  "free website to organize all your saves",
  "free social media bookmark manager",
  "organize all saved posts in one place free",
  "free X bookmarks organizer",
  "free Instagram saved posts viewer",
  "free TikTok favorites organizer",
  "free YouTube playlist organizer",
  "free Pinterest pins organizer",
  "Instagram saved posts viewer",
  "export Instagram saved posts JSON",
  "Instagram Reels archive",
  "X bookmarks manager",
  "Twitter bookmarks sync",
  "search X bookmarks",
  "YouTube playlist auto sync",
  "sync unlisted YouTube playlists",
  "export YouTube Watch Later playlists",
  "YouTube Google Takeout playlists CSV",
  "export Pinterest pins HTML",
  "Pinterest data request pins viewer",
  "TikTok Favorite Videos JSON export",
  "import TikTok favorites",
  "organize TikTok favorite videos",
  "social media bookmark manager",
  "organize Instagram collections",
  "multiple social media accounts bookmark manager",
  "private social saves library",
] as const;

export const SITE_UPDATED_AT = "2027-01-01";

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
  category: "Instagram" | "X (Twitter)" | "YouTube" | "Pinterest" | "TikTok" | "Workflow";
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
    question: "How does Saves Central sync YouTube playlists and Watch Later?",
    answer:
      "Paste any public or unlisted YouTube playlist URL in Saves Central—no Google OAuth required. Saves Central syncs unlimited linked playlists via the YouTube Data API v3, pulling full video titles, channel names, descriptions, hashtags, and thumbnails automatically for rich keyword and Gemini AI search, refreshing every 7 days in the background with on-demand manual refreshes (1-hour cooldown) and privacy-enhanced embeds. Because YouTube's Data API blocks access to the private Watch Later playlist even with OAuth, saving videos to an unlisted playlist gives you private automatic syncing—and you can still upload Google Takeout CSVs (like Watch later-videos.csv) anytime to import your private Watch Later backlog.",
  },
  {
    question: "How does Saves Central import Pinterest pins and boards?",
    answer:
      "Request your full data archive from Pinterest Settings → Privacy and data (Pinterest exports your entire account without category checkboxes), unzip the downloaded pinterest folder, open pins/, and upload the HTML file(s) such as 0001.html. Saves Central maps every board into a collection, renders pin images directly, strips export IP addresses, and preserves every pin with subtle badges for secret or unavailable pins.",
  },
  {
    question: "How does Saves Central import TikTok favorites?",
    answer:
      "In TikTok, go to Settings and privacy → Account → Download your data, request the archive in JSON format, then upload user_data_tiktok.json. Saves Central imports Favorite Videos and your Favorite Collection names. Note that if a TikTok collection is private, your videos still import and the collection name is preserved, but its contents land in Other (unlike public collections) so you can move them into your collections under Settings → TikTok.",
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
    question: "Can I add multiple accounts for the same social media platform?",
    answer:
      "Yes. On Saves Central Pro (and Founding Member plans), every platform supports up to two completely isolated social accounts—defaulting to Main and Alt, both renameable—under your single Saves Central login. Each account keeps its own separate saves, collections, Other bucket, All Saves & AI Search view, import history, and X or YouTube sync state using the exact same import flows. If a Pro subscription ever expires, existing Alt accounts stay browsable, searchable, renameable, and deletable in read-only mode.",
  },
  {
    question: "What is included in Saves Central Free vs. Pro ($9/month)?",
    answer:
      "Saves Central Free ($0 forever) includes unlimited archive imports (Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs), X OAuth bookmark sync with 14-day auto-refresh, unlimited linked YouTube playlist auto-sync with 7-day auto-refresh (no OAuth required), instant keyword search across all saves, 10 Gemini AI searches per month, and up to 5 manual collections. Saves Central Pro ($9/month) unlocks multiple social accounts per platform (Main + Alt, fully isolated), 200 Gemini AI searches per month, native Mobile Share Sheet saving on iOS and Android, unlimited manual collections, and upcoming MCP server access for AI assistants. Early supporters who joined before billing launched receive 1 year of Pro free.",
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
      "How to Auto-Sync YouTube Playlists & Import Watch Later (No OAuth Required)",
    shortTitle: "Sync YouTube playlists",
    description:
      "Paste any public or unlisted YouTube playlist URL into Saves Central to auto-sync full video titles, descriptions, hashtags, channels, and thumbnails every 7 days without Google OAuth—plus optional Google Takeout CSV import for private Watch Later.",
    summary:
      "Link any public or unlisted YouTube playlist URL for automatic 7-day syncing via the YouTube Data API v3 with full titles, descriptions, hashtags, and privacy-enhanced playback—no Google OAuth required. Google Takeout CSV upload also stays available for importing your private Watch Later list.",
    category: "YouTube",
    readingTime: "4 min read",
    publishedAt: "2026-12-20",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "sync YouTube playlists",
      "YouTube playlist auto sync",
      "sync unlisted YouTube playlists",
      "export YouTube Watch Later",
      "YouTube Google Takeout playlists CSV",
      "search YouTube playlists",
    ],
    video: PLATFORM_GUIDE_VIDEOS.youtube,
    steps: [
      {
        title: "Pick or create a public or unlisted YouTube playlist",
        body: "Open any public playlist in YouTube, or create an unlisted playlist for your saved videos. Unlisted playlists stay hidden from YouTube search and your public channel while still syncing cleanly—no Google OAuth required.",
      },
      {
        title: "Copy the YouTube playlist URL",
        body: "Click Share on the playlist or copy the browser URL containing ?list=... from YouTube.",
      },
      {
        title: "Paste the URL in Saves Central to link and sync",
        body: "Open Import & sync in Saves Central, select YouTube, paste the playlist URL, and click link. Saves Central uses the YouTube Data API v3 to import every video with full titles, channel names, descriptions, hashtags, and thumbnails.",
      },
      {
        title: "Stay synced every 7 days (or upload Takeout CSV for Watch Later)",
        body: "Linked playlists auto-sync in the background every 7 days with on-demand manual refreshes (1-hour cooldown) and unlimited playlists on Free & Pro. If you also want to migrate your private Watch Later list, use the optional Google Takeout CSV uploader below.",
      },
    ],
    sections: [
      {
        heading:
          "Why unlisted and public playlist URLs beat Google OAuth for YouTube syncing",
        paragraphs: [
          "YouTube's Data API blocks third-party access to the private Watch Later playlist even when an app asks for full Google OAuth permissions. Requiring Google sign-in would add unnecessary friction and account permissions without unlocking Watch Later.",
          "Instead, pasting any public or unlisted YouTube playlist URL lets Saves Central sync your videos directly through the YouTube Data API v3 with zero Google OAuth tokens stored. An unlisted playlist stays private to anyone without the link, while giving you automatic 7-day refreshes and rich video metadata for search.",
        ],
        bullets: [
          "Unlimited linked public and unlisted playlists included on both Free and Pro plans",
          "Pulls full video titles, channel names, video descriptions, hashtags, and thumbnails automatically for far richer keyword and Gemini AI search",
          "Auto-syncs every 7 days in the background with on-demand manual refreshes (1-hour cooldown)",
          "Deduplicates videos shared across multiple playlists and plays inside a privacy-enhanced youtube-nocookie.com embed",
        ],
      },
      {
        heading:
          "Optional: Import your private Watch Later playlist with Google Takeout CSV",
        paragraphs: [
          "If you already have a backlog inside YouTube's private Watch Later playlist, Google Takeout CSV import remains fully supported as a secondary option. Visit takeout.google.com, click Deselect all, select only YouTube and YouTube Music → playlists, unzip Takeout/YouTube and YouTube Music/playlists/, and upload Watch later-videos.csv (alongside playlists.csv or other *-videos.csv files if desired).",
          "Because Takeout CSVs contain only Video IDs and timestamps, Saves Central enriches newly imported CSV videos with titles and channel names via YouTube oEmbed, deduplicates shared videos cleanly across CSV imports and linked playlists, and keeps deleted or private records intact with their canonical URLs.",
        ],
        bullets: [
          "Works with Watch later-videos.csv alone or combined with playlists.csv and other *-videos.csv files",
          "Re-importing later merges new videos and preserves all linked playlists and custom collections",
          "Great one-time migration path before switching to an unlisted playlist for automatic syncing",
        ],
      },
      {
        heading: "Search and organize saved videos out of the algorithm",
        paragraphs: [
          "YouTube's home feed and Watch Later sidebar pull you straight back into recommendations. Inside Saves Central, every synced playlist becomes a calm collection—and full video titles, channel names, descriptions, and hashtags are immediately searchable in All Saves using both instant keyword search and Gemini AI search.",
        ],
      },
    ],
    faqs: [
      {
        question:
          "Why doesn't Saves Central use Google OAuth to sync my private Watch Later playlist?",
        answer:
          "YouTube's official Data API permanently blocks third-party access to the private Watch Later playlist even with Google OAuth. Saving videos into an unlisted YouTube playlist keeps them off your public profile while enabling seamless automatic syncing with zero OAuth friction, and Google Takeout CSV upload remains available anytime for importing your existing Watch Later list.",
      },
      {
        question:
          "How often do linked YouTube playlists auto-sync, and how many can I add?",
        answer:
          "Linked playlists automatically refresh in the background every 7 days, and you can trigger a manual refresh with a 1-hour cooldown whenever you add new videos. Both Free and Pro accounts support unlimited linked playlists.",
      },
      {
        question:
          "Can I still upload Google Takeout CSVs like Watch later-videos.csv?",
        answer:
          "Yes. Open the Google Takeout CSV section inside the YouTube importer and upload Watch later-videos.csv on its own or alongside playlists.csv and any other *-videos.csv files. Videos that also appear in a linked playlist deduplicate automatically without creating duplicates.",
      },
    ],
    ctaLabel: "Sync YouTube playlists",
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
    slug: "export-tiktok-favorites",
    title:
      "How to Export & Organize TikTok Favorite Videos (JSON Data Guide)",
    shortTitle: "Export TikTok favorites",
    description:
      "Step-by-step guide to requesting your TikTok account data in JSON format and importing Favorite Videos and Favorite Collection names from user_data_tiktok.json into Saves Central.",
    summary:
      "Request your official TikTok data download in JSON format (not TXT), unzip user_data_tiktok.json, and import your Favorite Videos and Favorite Collection names into Saves Central.",
    category: "TikTok",
    readingTime: "3 min read",
    publishedAt: "2026-12-28",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "export TikTok favorites",
      "download TikTok saved videos JSON",
      "user_data_tiktok.json",
      "import TikTok favorites",
      "organize TikTok collections",
    ],
    video: PLATFORM_GUIDE_VIDEOS.tiktok,
    steps: [
      {
        title: "Open Download your data in TikTok",
        body: "In TikTok, go to Settings and privacy → Account → Download your data.",
      },
      {
        title: "Select Likes and Favorites and choose JSON format",
        body: "Choose Select data to download → Likes and Favorites (or All data), make sure the file format is set to JSON (not TXT), and submit your data request.",
      },
      {
        title: "Download and unzip user_data_tiktok.json",
        body: "Once TikTok finishes preparing your archive, download and unzip the file to locate user_data_tiktok.json.",
      },
      {
        title: "Upload to Saves Central and organize collections",
        body: "Open Import & sync in Saves Central, select TikTok, and drop user_data_tiktok.json. Saves Central imports your Favorite Videos and Favorite Collection names—skipping likes, sounds, and hashtags—so you can browse and organize everything cleanly.",
      },
    ],
    sections: [
      {
        heading: "What Saves Central imports from user_data_tiktok.json",
        paragraphs: [
          "TikTok's JSON export bundles several activity logs into a single user_data_tiktok.json file. Saves Central focuses strictly on what you deliberately saved: your Favorite Videos (with links and timestamps) and your Favorite Collection names.",
          "Note on private collections: if a TikTok collection is private, your saved videos still import and the collection name is preserved, but the videos inside private collections land in Other (unlike public collections)—ready for quick per-row or bulk organizing inside Settings → TikTok.",
        ],
        bullets: [
          "Imports Favorite Videos and Favorite Collection names while skipping liked videos, sounds, and hashtags",
          "Deduplicates videos automatically on future re-imports without overwriting custom collections or moves",
          "Works with up to 50 MB JSON exports—no browser extensions or TikTok password sharing required",
          "Makes imported TikTok favorites searchable alongside Instagram, X, YouTube, and Pinterest in All Saves",
        ],
      },
      {
        heading: "Keep your TikTok saves searchable out of the feed",
        paragraphs: [
          "Re-finding a saved recipe, tutorial, or travel spot inside TikTok's For You feed is an invitation to lose twenty minutes scrolling. Importing user_data_tiktok.json into Saves Central brings your favorites into a calm, private library with instant keyword search and Gemini AI search.",
        ],
      },
    ],
    faqs: [
      {
        question: "Why do I have to pick JSON instead of TXT in TikTok?",
        answer:
          "TikTok's TXT export is an unstructured plain-text dump that loses reliable field boundaries, whereas the JSON export (user_data_tiktok.json) preserves structured Favorite Videos entries, timestamps, and Favorite Collection names cleanly.",
      },
      {
        question: "Does Saves Central import my TikTok Likes too?",
        answer:
          "No. Saves Central only imports Favorite Videos and Favorite Collection names from user_data_tiktok.json—likes, sounds, and hashtags are intentionally skipped so your library stays focused on posts you saved on purpose.",
      },
      {
        question: "Why do my imported TikTok videos start in Other?",
        answer:
          "If a TikTok collection is private, TikTok's export preserves the collection name and still imports your Favorite Videos, but does not include which videos belong inside that private collection (unlike public collections). Those videos land in Other so you can sort them into your collections under Settings → TikTok, and your organization is preserved across future re-imports.",
      },
    ],
    ctaLabel: "Import TikTok favorites",
    ctaHref: "/library?view=import&platform=tiktok",
  },
  {
    slug: "organize-social-media-saves",
    title: "How to Organize All Your Social Media Saves in One Free Website",
    shortTitle: "Organize all social saves",
    description:
      "A free website to organize all your social media saves across Instagram, X, YouTube, Pinterest & TikTok with collections and instant keyword & AI search.",
    summary:
      "Stop losing saved Reels, X threads, YouTube playlists, Pinterest pins, and TikTok favorites across five feeds. Learn how Saves Central organizes all your saves for free with All Saves search, custom collections, and Other triage.",
    category: "Workflow",
    readingTime: "4 min read",
    publishedAt: "2026-12-11",
    updatedAt: SITE_UPDATED_AT,
    keywords: [
      "free website to organize all your social media saves",
      "free website to organize all my saves",
      "free social media bookmark manager",
      "organize social media saves",
      "cross platform bookmark manager",
      "organize Instagram X YouTube Pinterest TikTok saves",
      "social media archive out of the feed",
    ],
    steps: [
      {
        title: "Connect auto-syncing platforms (X and YouTube)",
        body: "Connect your X account via official OAuth 2.0 PKCE for 14-day automatic bookmark refreshes, and paste any public or unlisted YouTube playlist URL for 7-day automatic syncing without Google OAuth—both included on the Free plan.",
      },
      {
        title: "Import official exports (Instagram, Pinterest, TikTok, and Watch Later)",
        body: "Upload official exports from Instagram (saved_posts.json and saved_collections.json), Pinterest (pins/*.html), TikTok (user_data_tiktok.json), and YouTube Google Takeout Watch Later CSVs—re-importing later deduplicates automatically.",
      },
      {
        title: "Search all 5 platforms at once in All Saves",
        body: "Press / in All Saves to run instant accent-insensitive keyword search or switch to Gemini AI search across captions, titles, creators, handles, hashtags, boards, playlists, and collection names.",
      },
      {
        title: "Triage Other saves into custom collections",
        body: "Open Settings for any platform to create custom collections (up to 5 free forever, unlimited on Pro) and move uncollected items out of Other per row or in bulk without disturbing imported collections.",
      },
    ],
    sections: [
      {
        heading: "One free website for Instagram, X, YouTube, Pinterest, and TikTok",
        paragraphs: [
          "Most people save recipes on Instagram or TikTok, technical threads on X, tutorials in YouTube playlists, and visual inspiration on Pinterest—then forget which app holds what. Saves Central brings all five platforms into one free, private web library behind a single All Saves search bar covering captions, titles, creators, handles, hashtags, boards, playlists, and collection names.",
          "Keyword search is instant and ignores letter case and accents automatically—typing 'cafe' matches 'Café' and 'resume' matches 'résumé'—while Gemini AI search (10 searches/month free, 200/month on Pro) lets you describe what you vaguely remember in plain English.",
        ],
      },
      {
        heading: "Sort Other saves without breaking imported collections, playlists, or boards",
        paragraphs: [
          "Exported Instagram collections, synced X Premium folders, linked YouTube playlists, and imported Pinterest boards stay protected from accidental renames or deletions so your source structure always stays trustworthy. Everything outside a collection—including free X bookmarks and newly imported TikTok Favorite Videos—lands cleanly in Other.",
          "Inside Settings for Instagram, X, YouTube, Pinterest, or TikTok, you can create custom collections, pick a destination per row or in bulk, undo a move back to Other in one click, and filter mixed collections by Imported vs Added items.",
        ],
        bullets: [
          "Press / to jump straight to search in All Saves and use Left/Right arrows to step through saved items out of the feed",
          "Unifies all 5 platforms in one free account: Instagram Reels & posts, X bookmarks, YouTube playlists & Watch Later, Pinterest pins & boards, and TikTok favorites",
          "Explicit per-row and bulk Move selectors prevent accidental one-click misfires",
          "Custom collections and manual moves survive future exports and automatic X & YouTube syncs",
        ],
      },
    ],
    faqs: [
      {
        question:
          "Is Saves Central really a free website to organize all my social media saves?",
        answer:
          "Yes. Saves Central Free ($0 forever) includes unlimited archive imports (Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs), X OAuth bookmark sync with 14-day auto-refresh, unlimited linked YouTube playlist auto-sync with 7-day auto-refresh, instant keyword search across all 5 platforms, 10 Gemini AI searches per month, and up to 5 custom collections.",
      },
      {
        question:
          "Will organizing posts in Saves Central change my Instagram, X, YouTube, Pinterest, or TikTok accounts?",
        answer:
          "No. Custom collections and moves happen privately inside Saves Central. Your Instagram, X, YouTube, Pinterest, and TikTok accounts are never modified.",
      },
      {
        question: "What happens if I delete a custom collection?",
        answer:
          "Deleting a custom collection removes the custom label and safely returns any saved items with no other collection back to Other—no saved posts, bookmarks, pins, or videos are deleted.",
      },
    ],
    ctaLabel: "Open your free library",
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
        isAccessibleForFree: true,
        image: `${SITE_URL}/opengraph-image`,
        screenshot: `${SITE_URL}/opengraph-image`,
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
              "Unlimited archive imports (Instagram, Pinterest, TikTok, YouTube Watch Later CSVs), X OAuth bookmark sync with 14-day auto-refresh, unlimited linked YouTube playlist auto-sync with 7-day auto-refresh (no OAuth required), instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections.",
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
              "Everything in Free plus multiple social accounts per platform (Main + Alt, fully isolated), 200 Gemini AI searches/month, native Mobile Share Sheet saving on iOS & Android, unlimited manual collections, and upcoming MCP server access for AI assistants.",
          },
        ],
        featureList: [
          "Import Instagram saved_posts.json and saved_collections.json exports without browser extensions",
          "Automatic mojibake caption repair for Instagram JSON exports",
          "Sync X (Twitter) bookmarks via official OAuth 2.0 PKCE with 14-day auto-refresh (included free)",
          "Auto-sync unlimited public or unlisted YouTube playlists every 7 days via YouTube Data API v3 (no Google OAuth required) with full titles, descriptions, hashtags, thumbnails, and privacy-enhanced embeds, plus optional Google Takeout CSV import for private Watch Later",
          "Import Pinterest privacy archive pins HTML files with direct image rendering, Story Pin slides, boards, and automatic IP address stripping",
          "Import TikTok Favorite Videos JSON exports with collection names ready to organize",
          "Unified cross-platform accent-insensitive keyword search and Gemini AI search (10/month on Free, 200/month on Pro)",
          "Multiple isolated social accounts (Main + Alt per platform, customizable labels), native iOS and Android Mobile Share Sheet saving, and upcoming MCP server access for AI assistants on Pro",
          "Private per-user library with signed HTTP-only session cookies and full account deletion",
        ],
      },
      {
        "@type": "HowTo",
        "@id": `${SITE_URL}/#howto`,
        name: "How to organize Instagram, X, YouTube, Pinterest, and TikTok saves with Saves Central",
        description:
          "Auto-sync X bookmarks and public or unlisted YouTube playlists, and import your Instagram, Pinterest, TikTok, and Watch Later exports into one private, searchable library in three steps.",
        step: [
          {
            "@type": "HowToStep",
            position: 1,
            name: "Connect or export your saves",
            text: "Connect X directly with OAuth 2.0 PKCE, paste any public or unlisted YouTube playlist URL for automatic syncing, or upload Instagram JSON exports (saved_posts.json and saved_collections.json), YouTube Google Takeout Watch Later CSVs, Pinterest pins HTML archives, or TikTok Favorite Videos JSON.",
          },
          {
            "@type": "HowToStep",
            position: 2,
            name: "Keep your archive fresh",
            text: "YouTube playlists auto-sync every 7 days and X bookmarks every 14 days with on-demand refreshes, while Instagram, Pinterest, TikTok, and Watch Later exports re-import cleanly without duplicates.",
          },
          {
            "@type": "HowToStep",
            position: 3,
            name: "Browse and sort in one place",
            text: "Search across all platforms with keyword or AI search, step through posts, Reels, bookmarks, YouTube videos, Pinterest boards, and TikTok favorites out of the feed, and organize saves from Other into custom collections.",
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
      image: `${SITE_URL}/guides/${guide.slug}/opengraph-image`,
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
      uploadDate: `${guide.updatedAt}T00:00:00Z`,
      duration: guide.video.isoDuration,
      thumbnailUrl: `${SITE_URL}/guides/${guide.slug}/opengraph-image`,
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
