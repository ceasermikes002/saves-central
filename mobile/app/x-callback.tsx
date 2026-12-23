import React, { useEffect, useRef } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { EmptyState } from "@/components/ui";
import { useLibrary } from "@/state";
import { colors, spacing, typography } from "@/theme";

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

/**
 * Fallback Expo Router handler for `savescentral://x-callback` redirects when
 * an external browser returns to the app outside `WebBrowser.openAuthSessionAsync`.
 */
export default function XCallbackRoute() {
  const params = useLocalSearchParams<{
    x_connected?: string | string[];
    x_error?: string | string[];
  }>();
  const xError = firstParam(params.x_error).trim();
  const { refreshLibrary } = useLibrary();
  const handledRef = useRef(false);

  useEffect(() => {
    if (xError || handledRef.current) return;
    handledRef.current = true;

    let active = true;
    refreshLibrary()
      .catch(() => {})
      .finally(() => {
        if (active) {
          router.replace("/(tabs)/sync");
        }
      });

    return () => {
      active = false;
    };
  }, [xError, refreshLibrary]);

  if (xError) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.center}>
          <EmptyState
            icon="alert-circle-outline"
            title="X connection did not complete"
            description={xError}
            actionLabel="Return to Sync"
            onAction={() => router.replace("/(tabs)/sync")}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.center}>
        <ActivityIndicator size="small" color={colors.ink} />
        <Text style={styles.statusText}>Finishing X bookmark sync...</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  statusText: {
    ...typography.bodyMedium,
    color: colors.muted,
  },
});
