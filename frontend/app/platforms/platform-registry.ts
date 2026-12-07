import type { ComponentType } from "react";
import { TikTokPostUnavailable } from "../components/platforms/tiktok-post";
import { InstagramLibrary } from "./instagram-library";
import { XLibraryUnavailable } from "./x-library";

export type PlatformId = "tiktok" | "instagram" | "x";

export interface PlatformEntry {
  id: PlatformId;
  label: string;
  Library: ComponentType;
}

export const platforms = [
  { id: "tiktok", label: "TikTok", Library: TikTokPostUnavailable },
  { id: "instagram", label: "Instagram", Library: InstagramLibrary },
  { id: "x", label: "X", Library: XLibraryUnavailable },
] as const satisfies readonly PlatformEntry[];
