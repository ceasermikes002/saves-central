import React from "react";
import { useLocalSearchParams } from "expo-router";
import { PlatformSettingsScreen } from "@/features/settings/platform-settings-screen";
import type { LibraryPlatform } from "@/types";

const VALID_PLATFORMS: readonly LibraryPlatform[] = [
  "instagram",
  "x",
  "youtube",
  "pinterest",
  "tiktok",
];

export default function PlatformSettingsRoute() {
  const { platform } = useLocalSearchParams<{ platform: string }>();
  const resolved: LibraryPlatform = VALID_PLATFORMS.includes(
    platform as LibraryPlatform,
  )
    ? (platform as LibraryPlatform)
    : "instagram";
  return <PlatformSettingsScreen platform={resolved} />;
}
