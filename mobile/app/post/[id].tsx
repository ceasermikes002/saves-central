import React from "react";
import { useLocalSearchParams } from "expo-router";
import { PostDetailScreen } from "@/features/library/post-detail-screen";

export default function PostDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PostDetailScreen postId={id ?? ""} />;
}
