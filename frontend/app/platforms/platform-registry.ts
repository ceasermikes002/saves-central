import type { ComponentType } from "react";
import { TikTokPostUnavailable } from "../components/platforms/tiktok-post";
import { InstagramLibrary } from "./instagram-library";
import { XLibrary } from "./x-library";
import { YouTubeLibrary } from "./youtube-library";

export type PlatformId = "tiktok" | "instagram" | "x" | "youtube";

export interface PlatformEntry {
  id: PlatformId;
  label: string;
  Library: ComponentType;
}

export const platforms = [
  { id: "instagram", label: "Instagram", Library: InstagramLibrary },
  { id: "x", label: "X", Library: XLibrary },
  { id: "youtube", label: "YouTube", Library: YouTubeLibrary },
  { id: "tiktok", label: "TikTok", Library: TikTokPostUnavailable },
] as const satisfies readonly PlatformEntry[];
