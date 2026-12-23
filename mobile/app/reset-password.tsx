import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Link, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ApiRequestError, apiRequest } from "@/api/client";
import { USE_PREVIEW_DATA } from "@/api/config";
import { Button, Input } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { colors, fonts, radii, spacing, typography } from "@/theme";

function extractToken(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? "").trim();
}

export default function ResetPasswordDeepLinkRoute() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = extractToken(params.token);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    setTokenExpired(false);

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      if (USE_PREVIEW_DATA) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      } else {
        await apiRequest("/api/v1/auth/reset", {
          method: "POST",
          body: { token, password },
          unauthenticated: true,
        });
      }

      setPassword("");
      setConfirmPassword("");
      setCompleted(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
    } catch (caught) {
      if (
        caught instanceof ApiRequestError &&
        (caught.code === "token invalid or expired" ||
          caught.status === 400 ||
          caught.message.toLowerCase().includes("expired"))
      ) {
        setTokenExpired(true);
      }
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not reset your password. Try again.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!token) {
    return (
      <AuthScreenShell
        title="Reset link incomplete."
        subtitle="This link is missing a valid password reset token. Request a fresh link to continue."
        showBackButton
        footer={
          <Link href="/(auth)/login" asChild>
            <Pressable>
              <Text style={styles.footerLink}>Back to sign in</Text>
            </Pressable>
          </Link>
        }
      >
        <Button
          label="Request a new reset link"
          variant="primary"
          size="lg"
          fullWidth
          onPress={() => router.replace("/(auth)/forgot-password")}
        />
      </AuthScreenShell>
    );
  }

  if (completed) {
    return (
      <AuthScreenShell
        title="Password updated."
        subtitle="Your password has been changed and all previous sessions were signed out for security."
      >
        <View style={styles.successBanner}>
          <Ionicons
            name="checkmark-circle"
            size={20}
            color={colors.success}
          />
          <Text style={styles.successText}>
            Sign in with your new password to access your library.
          </Text>
        </View>
        <Button
          label="Sign in with new password"
          variant="accent"
          size="lg"
          fullWidth
          onPress={() =>
            router.replace({
              pathname: "/(auth)/login",
              params: { reset: "1" },
            })
          }
        />
      </AuthScreenShell>
    );
  }

  return (
    <AuthScreenShell
      title="New password."
      subtitle="Enter at least 8 characters. Updating your password signs out existing sessions."
      showBackButton
      footer={
        <Link href="/(auth)/login" asChild>
          <Pressable>
            <Text style={styles.footerLink}>Back to sign in</Text>
          </Pressable>
        </Link>
      }
    >
      <Input
        label="New password"
        leftIcon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        placeholder="At least 8 characters"
        isPassword
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        editable={!submitting}
      />

      <Input
        label="Confirm new password"
        leftIcon="lock-closed-outline"
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        placeholder="Re-enter your new password"
        isPassword
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={handleSubmit}
        editable={!submitting}
      />

      {error ? (
        <View style={styles.errorBox}>
          <View style={styles.errorRow}>
            <Ionicons
              name="alert-circle-outline"
              size={17}
              color={colors.destructive}
            />
            <Text style={styles.errorText}>{error}</Text>
          </View>
          {tokenExpired ? (
            <Button
              label="Request a new reset link"
              variant="secondary"
              size="sm"
              onPress={() => router.replace("/(auth)/forgot-password")}
            />
          ) : null}
        </View>
      ) : null}

      <Button
        label="Update password"
        variant="primary"
        size="lg"
        fullWidth
        loading={submitting}
        onPress={handleSubmit}
      />
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  successBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.successTint,
    borderWidth: 1,
    borderColor: "#C6F0D8",
  },
  successText: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.success,
    flex: 1,
  },
  errorBox: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.destructiveTint,
    borderWidth: 1,
    borderColor: "#F5C2C0",
  },
  errorRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  footerLink: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
});
