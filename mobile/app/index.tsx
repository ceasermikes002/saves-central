import React from "react";
import { StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "@/state";
import { colors } from "@/theme";

export default function IndexRoute() {
  const { user, hydrated } = useAuth();

  if (!hydrated) {
    // Keep the warm ivory canvas underneath while AnimatedSplashScreen owns
    // the hydration state so no duplicate spinner flashes during launch.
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
