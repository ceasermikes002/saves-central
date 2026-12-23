import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Link, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { verifyEmailToken } from "@/api/auth";
import { USE_PREVIEW_DATA } from "@/api/config";
import { Button } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { useAuth } from "@/state";
import { colors, fonts, radii, spacing, typography } from "@/theme";

type VerifyState =
  | { status: "missing" }
  | { status: "verifying" }
  | { status: "verified"; email: string; hasSessionToken: boolean }
  | { status: "error"; message: string };

function extractToken(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? "").trim();
}

export default function VerifyEmailDeepLinkRoute() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = extractToken(params.token);
  const { user, isPreviewMode, refreshSession } = useAuth();

  const [state, setState] = useState<VerifyState>(() =>
    token ? { status: "verifying" } : { status: "missing" },
  );
  const attemptedTokenRef = useRef<string | null>(null);

  const runVerification = useCallback(
    async (candidateToken: string) => {
      if (!candidateToken) {
        setState({ status: "missing" });
        return;
      }

      setState({ status: "verifying" });

      try {
        if (USE_PREVIEW_DATA || isPreviewMode) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          setState({
            status: "verified",
            email: user?.email ?? "you@example.com",
            hasSessionToken: true,
          });
          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});
          return;
        }

        const result = await verifyEmailToken(candidateToken);
        if (result.token) {
          await refreshSession();
        }
        setState({
          status: "verified",
          email: result.user.email,
          hasSessionToken: Boolean(result.token),
        });
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
      } catch (caught) {
        setState({
          status: "error",
          message:
            caught instanceof Error
              ? caught.message
              : "This verification link is invalid or has expired.",
        });
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Error,
        ).catch(() => {});
      }
    },
    [isPreviewMode, refreshSession, user?.email],
  );

  useEffect(() => {
    if (!token) {
      setState({ status: "missing" });
      return;
    }
    // Single-use tokens must not be re-submitted on React strict-mode double mount.
    if (attemptedTokenRef.current === token) return;
    attemptedTokenRef.current = token;
    runVerification(token).catch(() => {});
  }, [token, runVerification]);

  const title =
    state.status === "verifying"
      ? "Verifying your email."
      : state.status === "verified"
        ? "Email verified."
        : state.status === "missing"
          ? "Link incomplete."
          : "Verification failed.";

  const subtitle =
    state.status === "verifying"
      ? "Confirming your single-use verification link with Saves Central."
      : state.status === "verified"
        ? `${state.email} is confirmed and ready to use.`
        : state.status === "missing"
          ? "Open the full verification link from your email inbox to verify your account."
          : "This link may have already been used or expired.";

  return (
    <AuthScreenShell
      title={title}
      subtitle={subtitle}
      showBackButton
      footer={
        <Link href="/(auth)/login" asChild>
          <Text style={styles.footerLink}>Back to sign in</Text>
        </Link>
      }
    >
      {state.status === "verifying" ? (
        <View style={styles.centerBlock}>
          <ActivityIndicator size="small" color={colors.ink} />
          <Text style={styles.statusCopy}>Checking verification token...</Text>
        </View>
      ) : null}

      {state.status === "verified" ? (
        <View style={styles.resultBlock}>
          <View style={styles.successBanner}>
            <Ionicons
              name="checkmark-circle"
              size={20}
              color={colors.success}
            />
            <Text style={styles.successText}>
              Your email address has been verified.
            </Text>
          </View>

          {user || isPreviewMode || state.hasSessionToken ? (
            <Button
              label="Open my library"
              variant="accent"
              size="lg"
              fullWidth
              onPress={() => router.replace("/(tabs)")}
            />
          ) : (
            <Button
              label="Continue to sign in"
              variant="primary"
              size="lg"
              fullWidth
              onPress={() => router.replace("/(auth)/login")}
            />
          )}
        </View>
      ) : null}

      {state.status === "missing" ? (
        <View style={styles.resultBlock}>
          <Button
            label="Go to sign in"
            variant="primary"
            size="lg"
            fullWidth
            onPress={() => router.replace("/(auth)/login")}
          />
        </View>
      ) : null}

      {state.status === "error" ? (
        <View style={styles.resultBlock}>
          <View style={styles.errorBanner}>
            <Ionicons
              name="alert-circle-outline"
              size={18}
              color={colors.destructive}
            />
            <Text style={styles.errorText}>{state.message}</Text>
          </View>
          <Button
            label="Try again"
            variant="secondary"
            fullWidth
            onPress={() => {
              attemptedTokenRef.current = token;
              runVerification(token).catch(() => {});
            }}
          />
          <Button
            label="Back to sign in"
            variant="primary"
            fullWidth
            onPress={() => router.replace("/(auth)/login")}
          />
        </View>
      ) : null}
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  centerBlock: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  statusCopy: {
    ...typography.caption,
    color: colors.muted,
  },
  resultBlock: {
    gap: spacing.sm,
  },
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
  errorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.destructiveTint,
    borderWidth: 1,
    borderColor: "#F5C2C0",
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
