import React from "react";
import { Redirect, Stack } from "expo-router";
import { useAuth } from "@/state";
import { colors } from "@/theme";

export default function AuthLayout() {
  const { user, hydrated } = useAuth();

  if (hydrated && user) {
    return <Redirect href="/(tabs)" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.accent },
      }}
    >
      <Stack.Screen name="login" options={{ animation: "fade" }} />
      <Stack.Screen name="signup" options={{ animation: "fade" }} />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="verify-email" />
    </Stack>
  );
}
