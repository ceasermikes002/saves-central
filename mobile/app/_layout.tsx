import React, { useCallback, useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { router, Stack, usePathname } from "expo-router";
import {
  ShareIntentProvider,
  useShareIntentContext,
} from "expo-share-intent";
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
import Purchases, { LOG_LEVEL } from "react-native-purchases";
import { extractSharePayload } from "@/api/share";
import { registerRevenueCatSdk } from "@/features/billing";
import { AnimatedSplashScreen } from "@/features/splash";
import {
  AuthProvider,
  BillingProvider,
  LibraryProvider,
  useAuth,
} from "@/state";
import { colors, fonts } from "@/theme";

// Keep the native launch screen visible until Outfit fonts are loaded and
// AnimatedSplashScreen paints its first frame for a zero-flash hand-off.
SplashScreen.preventAutoHideAsync().catch(() => {});

// Register the native RevenueCat SDK with our billing adapter; runtime calls
// remain guarded for Expo Go / web / unconfigured API keys.
registerRevenueCatSdk(Purchases, LOG_LEVEL);

function RootNavigator() {
  const { hydrated } = useAuth();
  const pathname = usePathname();
  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  const [splashFinished, setSplashFinished] = useState(false);

  const handleSplashFinish = useCallback(() => {
    setSplashFinished(true);
  }, []);

  // Forward incoming OS shares (iOS Share Extension / Android ACTION_SEND)
  // straight into the Quick Save modal with instant-save enabled.
  useEffect(() => {
    if (!hydrated || !hasShareIntent) return;

    const payload = extractSharePayload(shareIntent);
    resetShareIntent();

    const params: Record<string, string> = {
      autoSave: "1",
      shareNonce: String(Date.now()),
    };
    if (payload.url) params.url = payload.url;
    if (payload.title) params.title = payload.title;
    if (payload.rawText) params.text = payload.rawText;

    if (pathname === "/share" || pathname === "/") {
      router.replace({ pathname: "/share", params });
    } else {
      router.push({ pathname: "/share", params });
    }
  }, [hydrated, hasShareIntent, shareIntent, resetShareIntent, pathname]);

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
            headerShown: false,
            presentation: "modal",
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
          name="settings/billing"
          options={{ title: "Billing & Plan", headerBackTitle: "Settings" }}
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
    <ShareIntentProvider
      options={{
        scheme: "savescentral",
        resetOnBackground: true,
        disabled: Platform.OS === "web",
      }}
    >
      <SafeAreaProvider>
        <AuthProvider>
          <BillingProvider>
            <LibraryProvider>
              <RootNavigator />
            </LibraryProvider>
          </BillingProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </ShareIntentProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
