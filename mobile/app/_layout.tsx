import React, { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
  useFonts,
} from "@expo-google-fonts/outfit";
import { AnimatedSplashScreen } from "@/features/splash";
import { AuthProvider, LibraryProvider, useAuth } from "@/state";
import { colors, fonts } from "@/theme";

// Keep the native launch screen visible until Outfit fonts are loaded and
// AnimatedSplashScreen paints its first frame for a zero-flash hand-off.
SplashScreen.preventAutoHideAsync().catch(() => {});

function RootNavigator() {
  const { hydrated } = useAuth();
  const [splashFinished, setSplashFinished] = useState(false);

  const handleSplashFinish = useCallback(() => {
    setSplashFinished(true);
  }, []);

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          contentStyle: { backgroundColor: colors.background },
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.ink,
          headerShadowVisible: false,
          headerTitleStyle: {
            fontFamily: fonts.semibold,
            fontSize: 16,
            color: colors.ink,
          },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="verify-email" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ headerShown: false }} />
        <Stack.Screen name="x-callback" options={{ headerShown: false }} />
        <Stack.Screen
          name="share"
          options={{
            title: "Quick save",
            presentation: "modal",
            headerBackTitle: "Close",
          }}
        />
        <Stack.Screen
          name="collection/[id]"
          options={{ title: "Collection", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="post/[id]"
          options={{ title: "Saved post", headerBackTitle: "Back" }}
        />
        <Stack.Screen
          name="settings/[platform]"
          options={{ title: "Platform settings", headerBackTitle: "Settings" }}
        />
      </Stack>

      {!splashFinished && (
        <AnimatedSplashScreen
          isReady={hydrated}
          onFinish={handleSplashFinish}
        />
      )}
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
  });

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <LibraryProvider>
          <RootNavigator />
        </LibraryProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
