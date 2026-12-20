import type { ComponentType } from "react";
import { TikTokPostUnavailable } from "../components/platforms/tiktok-post";
import { InstagramLibrary } from "./instagram-library";
import { PinterestLibrary } from "./pinterest-library";
import { XLibrary } from "./x-library";
import { YouTubeLibrary } from "./youtube-library";

export type PlatformId =
  | "tiktok"
  | "instagram"
  | "x"
  | "youtube"
  | "pinterest";

export interface PlatformEntry {
  id: PlatformId;
  label: string;
  Library: ComponentType;
}

export const platforms = [
  { id: "instagram", label: "Instagram", Library: InstagramLibrary },
  { id: "x", label: "X", Library: XLibrary },
  { id: "youtube", label: "YouTube", Library: YouTubeLibrary },
  { id: "pinterest", label: "Pinterest", Library: PinterestLibrary },
  { id: "tiktok", label: "TikTok", Library: TikTokPostUnavailable },
] as const satisfies readonly PlatformEntry[];
