import React from "react";
import { useLocalSearchParams } from "expo-router";
import { ShareIntakeScreen } from "@/features/share/share-intake-screen";

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default function ShareRoute() {
  const params = useLocalSearchParams<{
    url?: string | string[];
    caption?: string | string[];
  }>();

  return (
    <ShareIntakeScreen
      initialUrl={firstParam(params.url)}
      initialCaption={firstParam(params.caption)}
    />
  );
}
