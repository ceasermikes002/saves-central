export interface GuideVideoSpec {
  /** Public URL path under `frontend/public/media/`. */
  src: string;
  title: string;
  caption: string;
  durationLabel: string;
  /** ISO 8601 duration for `VideoObject` JSON-LD metadata. */
  isoDuration: string;
  width: number;
  height: number;
}

export type VideoGuidePlatform = "instagram" | "youtube" | "pinterest" | "tiktok";

/**
 * Single source of truth for platform export walkthrough videos stored in `public/media/`.
 * Shared between public `/guides` pages, structured data, and in-app Import & sync panels.
 */
export const PLATFORM_GUIDE_VIDEOS: Record<VideoGuidePlatform, GuideVideoSpec> = {
  instagram: {
    src: "/media/ig_guide.mp4",
    title: "Instagram JSON export walkthrough",
    caption:
      "Requesting Saved posts in JSON from Instagram Accounts Center and locating saved_posts.json + saved_collections.json.",
    durationLabel: "2:43",
    isoDuration: "PT2M43S",
    width: 1280,
    height: 720,
  },
  youtube: {
    src: "/media/yt_guide.mp4",
    title: "YouTube Google Takeout playlists walkthrough",
    caption:
      "Selecting only YouTube playlists in Google Takeout and locating playlists.csv and *-videos.csv.",
    durationLabel: "0:42",
    isoDuration: "PT42S",
    width: 1280,
    height: 720,
  },
  pinterest: {
    src: "/media/pinterest_guide.mp4",
    title: "Pinterest data export walkthrough",
    caption:
      "Requesting your Pinterest archive from Privacy and data and finding the numbered HTML files inside pins/.",
    durationLabel: "0:35",
    isoDuration: "PT35S",
    width: 1280,
    height: 720,
  },
  tiktok: {
    src: "/media/tiktok_guide.mp4",
    title: "TikTok JSON data request preview",
    caption:
      "Where to request a JSON copy of your TikTok account data in Settings and privacy.",
    durationLabel: "0:13",
    isoDuration: "PT13S",
    width: 1280,
    height: 720,
  },
};
