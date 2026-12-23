import React from "react";
import { useLocalSearchParams } from "expo-router";
import { CollectionDetailScreen } from "@/features/collections/collection-detail-screen";
import { isLibraryPlatform } from "@/types";

export default function CollectionDetailRoute() {
  const { id, platform } = useLocalSearchParams<{
    id?: string;
    platform?: string;
  }>();
  const resolvedPlatform = isLibraryPlatform(platform) ? platform : undefined;
  return (
    <CollectionDetailScreen
      collectionId={id ?? ""}
      platform={resolvedPlatform}
    />
  );
}
