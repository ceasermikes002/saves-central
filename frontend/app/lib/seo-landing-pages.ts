import { SITE_NAME, SITE_URL } from "./seo";

export interface OrganizeFaq {
  question: string;
  answer: string;
}

export interface OrganizeStep {
  title: string;
  body: string;
}

export interface OrganizeSection {
  heading: string;
  paragraphs: readonly string[];
  bullets?: readonly string[];
}

export interface OrganizeLandingPage {
  slug: string;
  /** Concise label used in breadcrumbs and compact navigation. */
  shortTitle: string;
  /** Absolute `<title>` string kept strictly within 60 characters for SERP fit. */
  seoTitle: string;
  /** Primary visible H1 headline. */
  title: string;
  /** Meta description kept strictly within 145–158 characters. */
  description: string;
  /** Lead paragraph displayed in the hero and `/organize` index cards. */
  summary: string;
  /** Concise subtitle rendered inside the dynamic 1200×630 OpenGraph image. */
  ogSubtitle: string;
  /** Platform or scope label displayed alongside the Free badge. */
  platformLabel: string;
  /** Pricing pill displayed in metadata bars and OpenGraph cards. */
  badge: string;
  /** Feature pills shown at the bottom of the route-specific OpenGraph image. */
  ogPills: readonly string[];
  updatedAt: string;
  keywords: readonly string[];
  /** Feature list embedded in `SoftwareApplication` structured data. */
  featureList: readonly string[];
  sections: readonly OrganizeSection[];
  steps: readonly OrganizeStep[];
  faqs: readonly OrganizeFaq[];
  ctaHeading: string;
  ctaBody: string;
  ctaLabel: string;
  ctaHref: string;
  relatedGuideSlug: string;
  relatedGuideTitle: string;
}

const ORGANIZE_UPDATED_AT = "2026-12-29";

/**
 * Statically prerendered `/organize/[slug]` landing pages targeting high-intent
 * free social-bookmarking and platform-specific organizer searches.
 */
export const ORGANIZE_PAGES: readonly OrganizeLandingPage[] = [
  {
    slug: "free-social-media-saves-organizer",
    shortTitle: "All Social Saves",
    seoTitle: "Free Website to Organize All Your Saves | Saves Central",
    title: "Free Website to Organize All Your Saves",
    description:
      "A free website to organize all your saves across Instagram, X, YouTube, Pinterest, and TikTok. Auto-sync, import exports, and search privately for $0.",
    summary:
      "Bring Instagram saved posts and Reels, X bookmarks, YouTube playlists, Pinterest pins, and TikTok favorites into one private, searchable library on web and mobile—free forever.",
    ogSubtitle:
      "Organize Instagram, X, YouTube, Pinterest, and TikTok saves in one private library with keyword and Gemini AI search.",
    platformLabel: "All Platforms",
    badge: "Free forever",
    ogPills: [
      "Instagram + X + YouTube",
      "Pinterest + TikTok",
      "Keyword & AI Search",
      "$0 Free Forever",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free website to organize all my saves",
      "free website to organise all my saves",
      "free social media bookmark manager",
      "organize saved posts across platforms",
      "organise social media saves",
      "all saves bookmark organizer",
    ],
    featureList: [
      "Unified private library for Instagram, X (Twitter), YouTube, Pinterest, and TikTok saves",
      "Unlimited official archive imports for Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs",
      "Free X OAuth 2.0 PKCE bookmark sync with 14-day automatic refresh",
      "Unlimited linked public or unlisted YouTube playlists with 7-day auto-sync and no Google OAuth",
      "Instant case- and accent-insensitive keyword search plus 10 free Gemini AI searches per month",
      "Up to 5 manual collections on Free and unlimited manual collections on Pro",
    ],
    sections: [
      {
        heading: "One calm library for every platform you save on",
        paragraphs: [
          "Most people save recipes and design references on Instagram, threads on X, tutorials in YouTube playlists, visual boards on Pinterest, and quick clips in TikTok favorites—then lose track of which app holds what. Whether you are looking to organize or organise all your saves in one place, Saves Central brings all five platforms into a single private web and mobile library without algorithmic feeds pulling you back into scrolling.",
          "Your All Saves view puts one search bar across every imported and synced item. Instant keyword search matches captions, titles, creators, handles, hashtags, and collection names while ignoring case and accents (so 'cafe' finds 'Café'). When you only remember the gist of a post, switch to Gemini AI search to ask natural-language questions across your entire library.",
        ],
        bullets: [
          "Works across desktop web, mobile web, and iOS/Android with strict per-user privacy isolation",
          "Official imports and OAuth sync only—no fragile browser scrapers or social account passwords",
          "Uncollected items land in Other so you can triage them into custom collections without altering source platforms",
          "Re-importing newer exports deduplicates cleanly while preserving every custom collection you built",
        ],
      },
      {
        heading: "What is included in $0 Free Forever vs. Pro ($9/month)",
        paragraphs: [
          "Saves Central's Free plan is not a 7-day trial. Every core sync, archive import, and search workflow is included at $0 forever, and you only upgrade to Pro ($9/month) if you want multiple social accounts per platform (Main + Alt), higher AI search volume, unlimited manual collections, mobile Share Sheet saving, or upcoming MCP server access.",
        ],
        bullets: [
          "Free ($0 forever): unlimited archive imports (Instagram, Pinterest, TikTok, YouTube Watch Later CSVs), X 14-day OAuth auto-sync, unlimited YouTube playlist 7-day auto-sync (no OAuth), instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): everything in Free plus multiple social accounts per platform (Main + Alt, fully isolated), 200 Gemini AI searches/month, unlimited manual collections, native iOS & Android Mobile Share Sheet saving, and upcoming MCP server access for AI assistants",
          "Permanent account deletion and one-click X disconnect are available anytime in Settings",
        ],
      },
    ],
    steps: [
      {
        title: "Create your free private account",
        body: "Sign up for Saves Central at $0—no credit card required—to get an isolated, private library accessible on desktop and mobile.",
      },
      {
        title: "Connect automatic sync for X and YouTube",
        body: "Authorize X via official read-only OAuth 2.0 PKCE for 14-day auto-sync, and paste any public or unlisted YouTube playlist URL for 7-day auto-sync without Google OAuth.",
      },
      {
        title: "Upload official exports from Instagram, Pinterest, and TikTok",
        body: "Drop your Instagram JSON files, Pinterest pins HTML archive, TikTok user_data_tiktok.json, or YouTube Watch Later Takeout CSV into Import & sync.",
      },
      {
        title: "Search and sort everything out of the feed",
        body: "Use instant keyword search or Gemini AI search in All Saves, and move uncollected items out of Other into custom collections.",
      },
    ],
    faqs: [
      {
        question: "Is Saves Central really a free website to organise all my saves?",
        answer:
          "Yes. The Free plan is $0 forever with no time limit. It includes unlimited archive imports for Instagram, Pinterest, TikTok, and YouTube Watch Later CSVs, X OAuth bookmark sync with 14-day auto-refresh, unlimited YouTube playlist auto-sync every 7 days, instant keyword search, 10 Gemini AI searches per month, and up to 5 manual collections.",
      },
      {
        question: "Which platforms can I organize together in Saves Central?",
        answer:
          "You can organize Instagram saved posts and Reels, X (Twitter) bookmarks, YouTube playlists and Watch Later lists, Pinterest pins and boards, and TikTok Favorite Videos side by side in All Saves.",
      },
      {
        question: "When would I need Saves Central Pro ($9/month)?",
        answer:
          "Upgrade to Pro only if you want 200 Gemini AI searches per month (instead of 10), unlimited manual collections (instead of 5), native iOS and Android Mobile Share Sheet saving, or upcoming MCP server access for AI assistants.",
      },
      {
        question: "Does Saves Central require my social media passwords or browser extensions?",
        answer:
          "No. Saves Central uses official read-only OAuth 2.0 PKCE for X, public or unlisted playlist URLs via the YouTube Data API v3 (no Google OAuth), and official account data exports for Instagram, Pinterest, TikTok, and Watch Later.",
      },
    ],
    ctaHeading: "Start organizing every save in one place",
    ctaBody:
      "Create your free Saves Central library in under a minute—no credit card or browser extensions required.",
    ctaLabel: "Create free account",
    ctaHref: "/signup",
    relatedGuideSlug: "organize-social-media-saves",
    relatedGuideTitle:
      "How to Organize Instagram Saves & X Bookmarks in One Searchable Library",
  },
  {
    slug: "instagram-saved-posts",
    shortTitle: "Instagram Saved Posts",
    seoTitle: "Free Instagram Saved Posts Organizer | Saves Central",
    title: "Free Instagram Saved Posts & Reels Organizer",
    description:
      "Organize Instagram saved posts and Reels free with official JSON exports. No scrapers, auto mojibake caption repair, search, and custom collections for $0.",
    summary:
      "Import Instagram's official saved_posts.json and saved_collections.json exports to browse, search, and organize every saved Reel and post on desktop without risky browser scrapers.",
    ogSubtitle:
      "Official JSON export import with automatic mojibake caption repair, keyword & AI search, and custom collections.",
    platformLabel: "Instagram",
    badge: "Free forever",
    ogPills: [
      "Official JSON Export",
      "No Browser Scrapers",
      "Mojibake Caption Fix",
      "Search & Collections",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free Instagram saved posts viewer",
      "free Instagram saved posts organizer",
      "Instagram Reels archive organizer",
      "search Instagram saved posts",
      "Instagram saved_posts.json viewer",
      "organize Instagram collections desktop",
    ],
    featureList: [
      "Imports official Instagram saved_posts.json and saved_collections.json exports with zero browser scrapers",
      "Automatically repairs Latin-1/Windows-1252 mojibake in exported captions and emojis",
      "Preserves exported Instagram collections read-only and routes uncollected saves into Other",
      "Accent-insensitive keyword search plus Gemini AI search across captions, creators, and collections",
      "Clean deduplication on future re-imports without overwriting custom collections",
    ],
    sections: [
      {
        heading: "Browse and search Instagram saves safely without scrapers",
        paragraphs: [
          "Instagram makes it hard to search saved posts or review Reels on a desktop screen, and third-party browser extensions that scrape private Instagram endpoints routinely break or trigger security checkpoints. Saves Central takes the safe path: you upload Instagram's own official JSON export files (saved_posts.json and saved_collections.json) straight from Accounts Center.",
          "Because Instagram's JSON export often double-encodes UTF-8 characters as Latin-1 (mojibake)—turning emojis and accented words like 'Café' into garbled symbols—Saves Central automatically repairs recognizable mojibake on import while preserving the original export record.",
        ],
        bullets: [
          "No Instagram login, cookies, or fragile browser extensions required",
          "Exported Instagram collections stay read-only so your source structure never drifts",
          "Uncollected posts land in Other for fast sorting into custom collections",
          "Includes a discrepancy report if collection links reference items missing from saved_posts.json",
        ],
      },
      {
        heading: "Free forever for unlimited Instagram exports",
        paragraphs: [
          "Unlimited Instagram JSON imports and re-imports are included on the $0 Free plan. Each time you upload a newer archive, Saves Central deduplicates existing posts automatically and leaves your custom collections untouched.",
        ],
        bullets: [
          "Free ($0 forever): unlimited Instagram exports, instant accent-insensitive keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): multiple social accounts per platform (Main + Alt), 200 Gemini AI searches/month, unlimited manual collections, native Mobile Share Sheet saving on iOS and Android, and upcoming MCP server access",
        ],
      },
    ],
    steps: [
      {
        title: "Request your Saved export from Instagram Accounts Center",
        body: "Open Instagram Settings → Accounts Center → Your information and permissions → Export your information, select Saved under Your Instagram activity, and choose JSON format.",
      },
      {
        title: "Unzip and locate both JSON files",
        body: "Download the archive from Instagram and open your_instagram_activity/saved/ to find saved_posts.json and saved_collections.json.",
      },
      {
        title: "Upload into Saves Central",
        body: "Open Import & sync → Instagram and drop both files. Saves Central repairs mojibake captions, maps your collections, and routes uncollected saves into Other.",
      },
      {
        title: "Search and organize out of the feed",
        body: "Search captions, creators, and collections instantly with keyword or Gemini AI search, and organize Other saves into custom collections under Settings.",
      },
    ],
    faqs: [
      {
        question: "Is it safe to use Saves Central with my Instagram account?",
        answer:
          "Yes. Saves Central never asks for your Instagram password, session cookies, or a browser scraping extension. It only reads the official saved_posts.json and saved_collections.json files you download from Instagram Accounts Center.",
      },
      {
        question: "Why do emojis and accents look broken in raw Instagram JSON files?",
        answer:
          "Instagram's JSON exporter frequently outputs UTF-8 text mis-encoded as Latin-1 (mojibake). Saves Central detects and repairs recognizable mojibake automatically during import so captions and search results stay readable.",
      },
      {
        question: "What happens when I upload a newer Instagram export later?",
        answer:
          "Saves Central deduplicates posts per user using canonical post identities, adds new saves, and keeps all custom collections and manual moves you made out of Other intact.",
      },
      {
        question: "How many Instagram collections can I organize on the Free plan?",
        answer:
          "All of your exported Instagram collections import automatically with no cap. In addition, the $0 Free plan includes up to 5 manual collections for sorting Other saves, and Pro ($9/month) unlocks unlimited manual collections.",
      },
    ],
    ctaHeading: "Import your Instagram saves free",
    ctaBody:
      "Upload saved_posts.json and saved_collections.json to search every saved post and Reel privately.",
    ctaLabel: "Import Instagram saves",
    ctaHref: "/library?view=import&platform=instagram",
    relatedGuideSlug: "export-instagram-saved-posts",
    relatedGuideTitle:
      "How to Export and Browse Instagram Saved Posts & Reels (JSON Guide)",
  },
  {
    slug: "x-bookmarks",
    shortTitle: "X Bookmarks",
    seoTitle: "Free X (Twitter) Bookmarks Organizer | Saves Central",
    title: "Free X (Twitter) Bookmarks Organizer & Search",
    description:
      "Free X (Twitter) bookmarks organizer with 14-day OAuth 2.0 auto-sync, custom folders without X Premium, and fast keyword or AI search. $0 free forever.",
    summary:
      "Connect your X account with official read-only OAuth 2.0 PKCE for free 14-day automatic syncing, search across Note Tweets and handles, and organize bookmarks into custom collections without X Premium.",
    ogSubtitle:
      "Free 14-day OAuth 2.0 PKCE auto-sync, custom folders without X Premium, and instant keyword + Gemini AI search.",
    platformLabel: "X (Twitter)",
    badge: "Free forever",
    ogPills: [
      "14-Day OAuth Auto-Sync",
      "Works Without X Premium",
      "AES-256-GCM Encrypted",
      "Keyword & AI Search",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free X bookmarks organizer",
      "free Twitter bookmarks manager",
      "X bookmark folders without X Premium",
      "search X bookmarks free",
      "auto sync X bookmarks OAuth",
      "backup Twitter bookmarks free",
    ],
    featureList: [
      "Official read-only X OAuth 2.0 PKCE sync included free with automatic 14-day refresh",
      "Manual on-demand sync available every 24 hours",
      "Imports up to X's 800 most recent bookmarks and retains previously synced bookmarks over time",
      "Works for both free X accounts and X Premium—import Premium folders or build custom collections from Other",
      "Supports long-form Note Tweets, media previews, authors, handles, and deduplicated hashtags",
      "AES-256-GCM encrypted OAuth tokens with one-click disconnect anytime",
    ],
    sections: [
      {
        heading: "Organize X bookmarks into folders without X Premium",
        paragraphs: [
          "X locks native Bookmark Folders behind X Premium, leaving free X accounts with one long chronological pile that is painful to search. Saves Central gives free X users a clean way out: connect your account via official OAuth 2.0 PKCE, import up to X's API limit of 800 recent bookmarks, and sort them out of Other into custom collections.",
          "If you do have X Premium, your existing bookmark folders import automatically as collections too. Either way, every long-form Note Tweet, author handle, media preview, and hashtag becomes searchable via instant case- and accent-insensitive keyword search or Gemini AI search.",
        ],
        bullets: [
          "14-day automatic background sync is included on the $0 Free plan (plus manual Sync now every 24 hours)",
          "Read-only scopes only (bookmark.read, tweet.read, users.read, offline.access)—Saves Central never posts or likes on your behalf",
          "OAuth access and refresh tokens are encrypted at rest with AES-256-GCM",
          "Disconnecting X revokes tokens immediately while keeping all previously synced bookmarks readable in your archive",
        ],
      },
      {
        heading: "Free tier vs. Pro for X bookmark power users",
        paragraphs: [
          "Everything needed to keep your X bookmarks backed up and searchable is free forever. Upgrade to Pro only if you want more manual folders or higher monthly AI search capacity.",
        ],
        bullets: [
          "Free ($0 forever): X OAuth 2.0 PKCE 14-day auto-sync, 24-hour manual refresh, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): multiple social accounts per platform (Main + Alt), unlimited manual collections, 200 Gemini AI searches/month, native Mobile Share Sheet saving on iOS & Android, and upcoming MCP server access for AI assistants",
        ],
      },
    ],
    steps: [
      {
        title: "Open Import & sync and choose X",
        body: "Sign in to Saves Central, navigate to Import & sync, and select the X tab.",
      },
      {
        title: "Approve read-only OAuth 2.0 PKCE access",
        body: "Click Connect X account and authorize read-only bookmark scopes directly on X. No browser extensions or passwords are ever used.",
      },
      {
        title: "Import recent bookmarks and stay synced automatically",
        body: "Saves Central imports up to your 800 most recent bookmarks (plus any X Premium folders) and refreshes automatically every 14 days in the background.",
      },
      {
        title: "Search and sort into custom collections",
        body: "Use keyword or Gemini AI search across Note Tweets, authors, and hashtags, and sort unfoldered bookmarks from Other into custom collections.",
      },
    ],
    faqs: [
      {
        question: "Do I need X Premium to organize X bookmarks in Saves Central?",
        answer:
          "No. Saves Central works with free X accounts as well as X Premium. Free-account bookmarks land in Other where you can organize them into custom collections (up to 5 on Free, unlimited on Pro), while X Premium folders import automatically.",
      },
      {
        question: "Is X automatic bookmark sync really included on the Free plan?",
        answer:
          "Yes. Official X OAuth 2.0 PKCE sync with 14-day automatic background refreshes and 24-hour manual refreshes is included on the $0 Free Forever plan.",
      },
      {
        question: "Why does the first X sync pull up to 800 bookmarks?",
        answer:
          "X's official Bookmarks API v2 caps retrieval at the 800 most recent bookmarks per account. Once connected, Saves Central keeps every previously synced bookmark in your archive even as you save newer posts over time.",
      },
      {
        question: "Can Saves Central post to my X account or modify my bookmarks?",
        answer:
          "No. Saves Central only requests read-only scopes (bookmark.read, tweet.read, users.read, offline.access), encrypts tokens with AES-256-GCM, and lets you disconnect anytime without losing already-synced bookmarks.",
      },
    ],
    ctaHeading: "Sync your X bookmarks free",
    ctaBody:
      "Connect X with official read-only OAuth 2.0 PKCE for free 14-day auto-sync and instant search.",
    ctaLabel: "Connect X & sync bookmarks",
    ctaHref: "/library?view=import&platform=x",
    relatedGuideSlug: "sync-x-bookmarks",
    relatedGuideTitle:
      "How to Sync, Search & Organize X (Twitter) Bookmarks with OAuth",
  },
  {
    slug: "tiktok-favorites",
    shortTitle: "TikTok Favorites",
    seoTitle: "Free TikTok Favorites Organizer & Search | Saves Central",
    title: "Free TikTok Favorites Organizer & Search",
    description:
      "Import user_data_tiktok.json free to organize TikTok Favorite Videos and collection names, enrich metadata for search, and browse out of the feed for $0.",
    summary:
      "Upload TikTok's official user_data_tiktok.json export to import your Favorite Videos and Favorite Collection names, enrich metadata automatically for search, and organize saves out of Other.",
    ogSubtitle:
      "Import user_data_tiktok.json, enrich video metadata for keyword & AI search, and sort Favorite Videos into collections.",
    platformLabel: "TikTok",
    badge: "Free forever",
    ogPills: [
      "user_data_tiktok.json",
      "Metadata Enrichment",
      "Favorite Collections",
      "Keyword & AI Search",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free TikTok favorites organizer",
      "search TikTok saved videos",
      "user_data_tiktok.json viewer",
      "organize TikTok favorites out of feed",
      "TikTok Favorite Videos backup free",
      "import TikTok favorites JSON",
    ],
    featureList: [
      "Imports Favorite Videos and Favorite Collection names from official user_data_tiktok.json exports (up to 50 MB)",
      "Intentionally skips likes, sounds, and hashtags so your archive only holds deliberate saves",
      "Automatic metadata enrichment makes saved TikTok videos searchable by title, creator, and topic",
      "Organize imported favorites out of Other into your imported collection names or custom collections",
      "Deduplicates cleanly on future re-imports while preserving your collection assignments",
    ],
    sections: [
      {
        heading: "Turn user_data_tiktok.json into a searchable video archive",
        paragraphs: [
          "TikTok's raw JSON data download gives you a list of Favorite Video URLs, timestamps, and Favorite Collection names—not a browsable library. Uploading user_data_tiktok.json to Saves Central filters out noisy likes, sounds, and hashtags so only the videos you deliberately favorited enter your library.",
          "Saves Central automatically enriches imported TikTok favorites with video metadata so you can actually find that recipe, workout, or travel recommendation later with instant keyword search or Gemini AI search—without getting pulled back into the For You feed.",
        ],
        bullets: [
          "Supports official TikTok JSON exports up to 50 MB—no browser extensions or TikTok credentials required",
          "Imports both Favorite Videos and your existing Favorite Collection names",
          "For private TikTok collections, videos still import and collection names are preserved, while the videos land in Other (unlike public collections) for fast per-row or bulk sorting",
          "Future re-imports deduplicate videos automatically and preserve every collection assignment you made",
        ],
      },
      {
        heading: "Included free forever alongside your other platforms",
        paragraphs: [
          "Unlimited TikTok JSON archive imports are free forever, and your TikTok favorites become searchable right alongside Instagram Reels, YouTube playlists, X bookmarks, and Pinterest pins in All Saves.",
        ],
        bullets: [
          "Free ($0 forever): unlimited TikTok JSON imports, automatic metadata enrichment, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): multiple social accounts per platform (Main + Alt), 200 Gemini AI searches/month, unlimited manual collections, native iOS & Android Mobile Share Sheet saving, and upcoming MCP server access",
        ],
      },
    ],
    steps: [
      {
        title: "Request your TikTok data in JSON format",
        body: "In TikTok, go to Settings and privacy → Account → Download your data, pick Likes and Favorites (or All data), and select JSON—not TXT.",
      },
      {
        title: "Download and unzip user_data_tiktok.json",
        body: "Once TikTok prepares your archive, download and extract it to locate user_data_tiktok.json.",
      },
      {
        title: "Upload into Saves Central for automatic enrichment",
        body: "Open Import & sync → TikTok and drop user_data_tiktok.json. Saves Central imports Favorite Videos and collection names while enriching metadata for search.",
      },
      {
        title: "Sort out of Other and search anytime",
        body: "Move videos from Other into your Favorite Collections under Settings → TikTok, and search across your entire library anytime.",
      },
    ],
    faqs: [
      {
        question: "Why do imported TikTok favorites start in the Other collection?",
        answer:
          "If a TikTok collection is private, TikTok's export preserves your collection names and still imports all of your Favorite Videos, but omits which videos belong inside private collections (unlike public collections). Saves Central places those videos in Other so you can sort them in bulk under Settings → TikTok, and preserves your moves across future re-imports.",
      },
      {
        question: "Does Saves Central import all my TikTok Likes too?",
        answer:
          "No. Saves Central intentionally imports only Favorite Videos and Favorite Collection names—skipping likes, sounds, and hashtags so your archive stays clean and purposeful.",
      },
      {
        question: "Why must I choose JSON instead of TXT when exporting from TikTok?",
        answer:
          "TikTok's TXT download is unstructured plain text, whereas user_data_tiktok.json preserves clean fields for every Favorite Video URL, timestamp, and Favorite Collection name.",
      },
      {
        question: "Can I search my TikTok favorites with keywords and AI?",
        answer:
          "Yes. Saves Central enriches imported TikTok favorites with metadata so both instant accent-insensitive keyword search and Gemini AI search (10/month Free, 200/month Pro) work across your saved videos.",
      },
    ],
    ctaHeading: "Organize your TikTok favorites free",
    ctaBody:
      "Drop user_data_tiktok.json into Saves Central to enrich, search, and sort your Favorite Videos privately.",
    ctaLabel: "Import TikTok favorites",
    ctaHref: "/library?view=import&platform=tiktok",
    relatedGuideSlug: "export-tiktok-favorites",
    relatedGuideTitle:
      "How to Export & Organize TikTok Favorite Videos (JSON Data Guide)",
  },
  {
    slug: "youtube-playlists",
    shortTitle: "YouTube Playlists",
    seoTitle: "Free YouTube Playlist Organizer | Saves Central",
    title: "Free YouTube Playlist & Watch Later Organizer",
    description:
      "Auto-sync unlimited public or unlisted YouTube playlists every 7 days free with no Google OAuth, import Watch Later CSVs, and watch with nocookie embeds.",
    summary:
      "Link unlimited public or unlisted YouTube playlists for automatic 7-day syncing with zero Google OAuth, import your private Watch Later backlog via Google Takeout CSV, and watch inside distraction-free youtube-nocookie embeds.",
    ogSubtitle:
      "Unlimited 7-day playlist auto-sync with no Google OAuth, Watch Later CSV import, and distraction-free embeds.",
    platformLabel: "YouTube",
    badge: "Free forever",
    ogPills: [
      "No Google OAuth",
      "7-Day Auto-Sync",
      "Watch Later CSV",
      "youtube-nocookie Embeds",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free YouTube playlist organizer",
      "organize YouTube Watch Later free",
      "sync unlisted YouTube playlists without OAuth",
      "search YouTube playlists",
      "YouTube Watch Later CSV viewer",
      "distraction free YouTube playlist viewer",
    ],
    featureList: [
      "Unlimited linked public or unlisted YouTube playlists auto-synced every 7 days on Free and Pro",
      "Zero Google OAuth required—just paste any public or unlisted playlist URL",
      "Pulls full video titles, channel names, descriptions, hashtags, and thumbnails via YouTube Data API v3",
      "Optional Google Takeout CSV import for private Watch Later playlists (Watch later-videos.csv)",
      "Privacy-enhanced youtube-nocookie.com embeds free of algorithm recommendations",
      "On-demand manual playlist refresh with a 1-hour cooldown and automatic cross-playlist deduplication",
    ],
    sections: [
      {
        heading: "Auto-sync unlimited YouTube playlists with zero Google OAuth",
        paragraphs: [
          "YouTube's Data API permanently blocks third-party access to your private Watch Later playlist even when an app asks for full Google OAuth permissions. Instead of asking you to hand over broad Google account access, Saves Central lets you paste any public or unlisted YouTube playlist URL and syncs it automatically every 7 days via the YouTube Data API v3.",
          "Using an unlisted YouTube playlist keeps your saved videos off your public channel and out of YouTube search while giving you automatic 7-day syncing, rich metadata (full titles, channel names, video descriptions, hashtags, and thumbnails), and clean playback inside privacy-enhanced youtube-nocookie.com embeds—no recommendation sidebar pulling you off track.",
        ],
        bullets: [
          "Unlimited linked public and unlisted playlists are included free on both Free and Pro plans",
          "On-demand manual refresh available anytime (1-hour cooldown) right after adding new videos",
          "Full titles, descriptions, channels, and hashtags power both instant keyword search and Gemini AI search",
          "Videos appearing in multiple playlists deduplicate cleanly across your library",
        ],
      },
      {
        heading: "Bring over your private Watch Later backlog with Takeout CSV",
        paragraphs: [
          "Already have hundreds of videos sitting in YouTube's private Watch Later list? Upload Watch later-videos.csv (and optionally playlists.csv or other *-videos.csv files) from Google Takeout inside the YouTube importer. Saves Central enriches CSV imports with video titles and channel names via YouTube oEmbed and deduplicates any video that also appears in a linked playlist.",
        ],
        bullets: [
          "Free ($0 forever): unlimited linked YouTube playlists with 7-day auto-sync, unlimited Watch Later Takeout CSV imports, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): 200 Gemini AI searches/month, unlimited manual collections, native Mobile Share Sheet saving on iOS & Android, and upcoming MCP server access",
        ],
      },
    ],
    steps: [
      {
        title: "Copy any public or unlisted YouTube playlist URL",
        body: "Use an existing public playlist or create an unlisted playlist in YouTube for private, OAuth-free automatic syncing, then copy its URL containing ?list=....",
      },
      {
        title: "Paste the playlist URL into Saves Central",
        body: "Open Import & sync → YouTube, paste the URL, and link the playlist. Saves Central pulls full video titles, channels, descriptions, hashtags, and thumbnails.",
      },
      {
        title: "Optional: Upload Watch later-videos.csv from Google Takeout",
        body: "Export playlists from takeout.google.com and drop Watch later-videos.csv into the Takeout CSV uploader to migrate your private Watch Later backlog.",
      },
      {
        title: "Search and watch without algorithm distractions",
        body: "Search across titles, channels, and descriptions in All Saves and watch videos directly inside privacy-enhanced youtube-nocookie embeds.",
      },
    ],
    faqs: [
      {
        question: "How many YouTube playlists can I auto-sync on the Free plan?",
        answer:
          "Unlimited. Both the $0 Free plan and Pro ($9/month) support unlimited linked public or unlisted YouTube playlists with automatic 7-day background syncing and 1-hour manual refresh cooldowns.",
      },
      {
        question: "Why doesn't Saves Central require Google OAuth for YouTube?",
        answer:
          "YouTube's Data API blocks third-party access to the private Watch Later playlist even with Google OAuth. Linking public or unlisted playlists gives you automatic 7-day syncing with zero Google account permissions, and Google Takeout CSV upload handles private Watch Later migrations.",
      },
      {
        question: "Can I watch saved videos without YouTube's recommendation feed?",
        answer:
          "Yes. Saves Central plays videos inside privacy-enhanced youtube-nocookie.com embeds inside your calm library view so you can watch what you saved without getting pulled into home-feed recommendations.",
      },
      {
        question: "Will uploading Watch later-videos.csv duplicate videos already in my linked playlists?",
        answer:
          "No. Saves Central deduplicates YouTube videos automatically across linked playlists and Google Takeout CSV uploads.",
      },
    ],
    ctaHeading: "Auto-sync your YouTube playlists free",
    ctaBody:
      "Paste any public or unlisted playlist URL or upload your Watch Later CSV—no Google OAuth required.",
    ctaLabel: "Sync YouTube playlists",
    ctaHref: "/library?view=import&platform=youtube",
    relatedGuideSlug: "export-youtube-playlists",
    relatedGuideTitle:
      "How to Auto-Sync YouTube Playlists & Import Watch Later (No OAuth Required)",
  },
  {
    slug: "pinterest-pins",
    shortTitle: "Pinterest Pins",
    seoTitle: "Free Pinterest Pins & Boards Organizer | Saves Central",
    title: "Free Pinterest Pins & Boards Viewer & Backup",
    description:
      "View, search, and back up Pinterest pins and boards free from your privacy HTML archive. Direct pin images, Story Pin slides, and stripped IP addresses.",
    summary:
      "Upload the pins/*.html files from your official Pinterest privacy data archive to browse every board with direct high-resolution images, Story Pin slides, and automatic IP address stripping—free forever.",
    ogSubtitle:
      "Direct i.pinimg.com images, Story Pin slides, board collections, and automatic export IP address stripping.",
    platformLabel: "Pinterest",
    badge: "Free forever",
    ogPills: [
      "pins/*.html Archive",
      "Direct Pin Images",
      "Story Pin Slides",
      "IP Addresses Stripped",
    ],
    updatedAt: ORGANIZE_UPDATED_AT,
    keywords: [
      "free Pinterest pins organizer",
      "free Pinterest pins backup viewer",
      "Pinterest data export HTML viewer",
      "search Pinterest boards offline",
      "Pinterest pins 0001.html viewer",
      "organize Pinterest pins out of feed",
    ],
    featureList: [
      "Parses numbered Pinterest privacy export HTML files (pins/0001.html, 0002.html, etc.) in one batch",
      "Direct high-resolution i.pinimg.com image rendering with multi-slide Story Pin navigation",
      "Maps every Pinterest board into a collection and routes board-less pins into Other",
      "Automatically strips export IP addresses from Pinterest HTML records before storing anything",
      "Preserves secret and unavailable pins with subtle badges plus external canonical source links",
      "Cross-platform keyword and Gemini AI search across titles, descriptions, hashtags, and boards",
    ],
    sections: [
      {
        heading: "Turn Pinterest's HTML archive into a visual, searchable backup",
        paragraphs: [
          "Pinterest's official privacy data download hands you raw numbered HTML files (pins/0001.html, 0002.html, and so on) that are awkward to browse and mix your saved pins with technical fields like IP addresses. Saves Central parses all of your pins/*.html files together, maps every board into a clean collection, and renders high-resolution images directly from i.pinimg.com.",
          "Multi-page Story Pins stay navigable slide by slide, external canonical source links remain one click away, and pins from secret boards or removed sources are preserved with subtle Secret or Unavailable badges instead of silently disappearing.",
        ],
        bullets: [
          "Explicitly strips the IP Address field from Pinterest's export so it is never stored in your library",
          "Upload multiple numbered HTML files from pins/ at once with automatic pin deduplication",
          "Re-importing a newer Pinterest archive merges new pins and boards while preserving custom collections",
          "Browse boards out of Pinterest's endless discovery feed and search pins alongside Instagram, X, YouTube, and TikTok",
        ],
      },
      {
        heading: "Free forever for unlimited Pinterest backups",
        paragraphs: [
          "Unlimited Pinterest archive imports, board mapping, direct image viewing, and instant search are included at $0 forever.",
        ],
        bullets: [
          "Free ($0 forever): unlimited Pinterest pins/*.html imports, direct image and Story Pin slide viewer, instant accent-insensitive keyword search, 10 Gemini AI searches/month, and up to 5 manual collections",
          "Pro ($9/month): multiple social accounts per platform (Main + Alt), 200 Gemini AI searches/month, unlimited manual collections, native iOS & Android Mobile Share Sheet saving, and upcoming MCP server access",
        ],
      },
    ],
    steps: [
      {
        title: "Request your privacy data archive from Pinterest",
        body: "Open Pinterest Settings → Privacy and data and click Request your data. Pinterest exports your full account archive without category checkboxes.",
      },
      {
        title: "Unzip the pinterest folder and open pins/",
        body: "Download and extract the ZIP Pinterest emails you, then open pinterest/pins/ to find 0001.html (and 0002.html, etc. for larger archives).",
      },
      {
        title: "Drop the pins/*.html files into Saves Central",
        body: "Open Import & sync → Pinterest and upload all numbered HTML files from pins/ together. Saves Central strips IP addresses, maps boards, and renders pin images directly.",
      },
      {
        title: "Browse boards and search across platforms",
        body: "Step through Story Pin slides, follow external source links, and search titles, descriptions, hashtags, and boards with keyword or Gemini AI search.",
      },
    ],
    faqs: [
      {
        question: "Do I need to upload my entire Pinterest ZIP archive?",
        answer:
          "No. Pinterest only lets you request a full account archive, but after unzipping the downloaded pinterest folder you only need to upload the numbered HTML file(s) inside pinterest/pins/ (such as 0001.html and 0002.html).",
      },
      {
        question: "Does Saves Central store the IP addresses included in Pinterest's export?",
        answer:
          "No. Saves Central explicitly strips the IP Address field from Pinterest's export HTML during parsing so it is never stored in your library.",
      },
      {
        question: "Are secret boards, Story Pins, and deleted pins preserved?",
        answer:
          "Yes. Multi-slide Story Pins render with slide navigation, and secret or no-longer-live pins remain preserved in your backup with subtle Secret or Unavailable badges.",
      },
      {
        question: "Can I view and search my Pinterest pins for free?",
        answer:
          "Yes. Unlimited Pinterest archive imports, board collections, direct i.pinimg.com image rendering, instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections are included on the $0 Free Forever plan.",
      },
    ],
    ctaHeading: "Back up and search your Pinterest pins free",
    ctaBody:
      "Upload pins/*.html from your Pinterest privacy archive for direct images, Story Pin slides, and clean board search.",
    ctaLabel: "Import Pinterest pins",
    ctaHref: "/library?view=import&platform=pinterest",
    relatedGuideSlug: "export-pinterest-pins",
    relatedGuideTitle:
      "How to Export & Organize Pinterest Pins and Boards (Privacy Data Archive Guide)",
  },
];

export function getOrganizePageBySlug(
  slug: string,
): OrganizeLandingPage | undefined {
  return ORGANIZE_PAGES.find((page) => page.slug === slug);
}

/**
 * Builds `@graph` JSON-LD (`BreadcrumbList`, `WebPage`, `SoftwareApplication`, and `FAQPage`)
 * for a `/organize/[slug]` landing page so visible copy and structured data stay synchronized.
 */
export function buildOrganizePageJsonLd(
  page: OrganizeLandingPage,
): Record<string, unknown> {
  const url = `${SITE_URL}/organize/${page.slug}`;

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
            name: "Organize",
            item: `${SITE_URL}/organize`,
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
        "@id": url,
        url,
        name: page.seoTitle,
        description: page.description,
        inLanguage: "en-US",
        dateModified: page.updatedAt,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        breadcrumb: { "@id": `${url}#breadcrumbs` },
        about: { "@id": `${url}#app` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${url}#app`,
        name: `${SITE_NAME} — ${page.shortTitle}`,
        url,
        applicationCategory: "ProductivityApplication",
        operatingSystem: "Web, iOS, Android",
        inLanguage: "en-US",
        isAccessibleForFree: true,
        description: page.description,
        publisher: {
          "@type": "Organization",
          "@id": `${SITE_URL}/#organization`,
          name: SITE_NAME,
          url: SITE_URL,
          logo: {
            "@type": "ImageObject",
            url: `${SITE_URL}/logo/saves-central-logo.png`,
          },
        },
        offers: [
          {
            "@type": "Offer",
            name: "Saves Central Free",
            price: "0",
            priceCurrency: "USD",
            description:
              "Free forever: unlimited archive imports (Instagram, Pinterest, TikTok, YouTube Watch Later CSVs), X 14-day OAuth auto-sync, unlimited YouTube playlist 7-day auto-sync (no OAuth), instant keyword search, 10 Gemini AI searches/month, and up to 5 manual collections.",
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
              "Everything in Free plus multiple social accounts per platform (Main + Alt), 200 Gemini AI searches/month, unlimited manual collections, native iOS & Android Mobile Share Sheet saving, and upcoming MCP server access.",
          },
        ],
        featureList: [...page.featureList],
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
