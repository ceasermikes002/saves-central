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
    text?: string | string[];
    caption?: string | string[];
    title?: string | string[];
    autoSave?: string | string[];
    pendingShare?: string | string[];
    shareNonce?: string | string[];
  }>();

  return (
    <ShareIntakeScreen
      initialUrl={firstParam(params.url)}
      initialText={firstParam(params.text)}
      initialCaption={firstParam(params.caption)}
      initialTitle={firstParam(params.title)}
      autoSave={firstParam(params.autoSave) === "1"}
      pendingShare={firstParam(params.pendingShare) === "1"}
      shareNonce={firstParam(params.shareNonce)}
    />
  );
}
