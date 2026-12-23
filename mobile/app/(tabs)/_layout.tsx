import React from "react";
import { Redirect, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/state";
import { colors, fonts, useResponsiveLayout } from "@/theme";

export default function TabsLayout() {
  const { user, hydrated } = useAuth();
  const layout = useResponsiveLayout();

  if (hydrated && !user) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelPosition: layout.isTablet ? "beside-icon" : "below-icon",
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopColor: colors.line,
          borderTopWidth: 1,
          paddingHorizontal: layout.isWide ? 180 : layout.isTablet ? 72 : 0,
        },
        tabBarLabelStyle: {
          fontFamily: fonts.medium,
          fontSize: layout.isTablet ? 13 : 11,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Saves",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "bookmark" : "bookmark-outline"}
              size={size}
              color={color == null || typeof color === "number" ? colors.ink : color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="collections"
        options={{
          title: "Collections",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "folder" : "folder-outline"}
              size={size}
              color={color == null || typeof color === "number" ? colors.ink : color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="sync"
        options={{
          title: "Sync",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "cloud-download" : "cloud-download-outline"}
              size={size}
              color={color == null || typeof color === "number" ? colors.ink : color}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Settings",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "settings" : "settings-outline"}
              size={size}
              color={color == null || typeof color === "number" ? colors.ink : color}
            />
          ),
        }}
      />
    </Tabs>
  );
}
