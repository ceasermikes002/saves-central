import React from "react";
import { StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import { useAuth } from "@/state";
import { colors } from "@/theme";

export default function IndexRoute() {
  const { user, hydrated } = useAuth();
  const { hasShareIntent } = useShareIntentContext();

  if (!hydrated || hasShareIntent) {
    // Keep the warm ivory canvas underneath while AnimatedSplashScreen owns
    // hydration or RootNavigator hands an incoming OS share off to `/share`.
    return <View style={styles.backdrop} />;
  }

  if (user) {
    return <Redirect href="/(tabs)" />;
  }

  return <Redirect href="/(auth)/login" />;
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
