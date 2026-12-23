import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  ApiRequestError,
  USE_PREVIEW_DATA,
  resendVerificationEmail,
} from "@/api";
import { Button, Input, type InputRef } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { useAuth } from "@/state";
import { colors, fonts, hitSlop, radii, spacing, typography } from "@/theme";

const RESEND_COOLDOWN_SECONDS = 60;

export default function LoginRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ reset?: string }>();
  const passwordJustReset = params.reset === "1";
  const { signIn } = useAuth();

  const passwordInputRef = useRef<InputRef>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleSubmit = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }

    setError(null);
    setUnverifiedEmail(null);
    setResendNotice(null);
    setSubmitting(true);
    try {
      await signIn({ email: trimmed, password });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      router.replace("/(tabs)");
    } catch (caught) {
      if (
        caught instanceof ApiRequestError &&
        (caught.status === 403 || caught.code === "email not verified")
      ) {
        setUnverifiedEmail(trimmed);
      }
      setError(
        caught instanceof Error ? caught.message : "Could not sign in.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!unverifiedEmail || resending || resendCooldown > 0) return;
    setResending(true);
    setResendNotice(null);
    try {
      if (!USE_PREVIEW_DATA) {
        await resendVerificationEmail(unverifiedEmail);
      }
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setResendNotice(
        `Verification link sent to ${unverifiedEmail}. Check your inbox.`,
      );
    } catch (caught) {
      setResendNotice(
        caught instanceof Error
          ? caught.message
          : "Could not resend verification email.",
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthScreenShell
      title="Welcome back."
      subtitle="Sign in to browse and organize your private saved library."
      activeMode="login"
      footer={
        <View style={styles.footerRow}>
          <Ionicons
            name="lock-closed-outline"
            size={13}
            color={colors.mutedSoft}
          />
          <Text style={styles.footerText}>
            Private by default. Your saves stay yours.
          </Text>
        </View>
      }
    >
      {passwordJustReset ? (
        <View style={styles.successBanner}>
          <Ionicons
            name="checkmark-circle"
            size={18}
            color={colors.success}
          />
          <Text style={styles.successText}>
            Password updated. Sign in with your new password.
          </Text>
        </View>
      ) : null}

      <Input
        label="Email"
        leftIcon="mail-outline"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordInputRef.current?.focus()}
        editable={!submitting}
      />

      <Input
        ref={passwordInputRef}
        label="Password"
        labelRight={
          <Link href="/(auth)/forgot-password" asChild>
            <Pressable hitSlop={hitSlop}>
              <Text style={styles.forgotText}>Forgot password?</Text>
            </Pressable>
          </Link>
        }
        leftIcon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        placeholder="Your password"
        isPassword
        autoComplete="password"
        textContentType="password"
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
          {unverifiedEmail ? (
            <Button
              label={
                resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : "Resend verification email"
              }
              variant="secondary"
              size="sm"
              loading={resending}
              disabled={resendCooldown > 0}
              onPress={handleResendVerification}
            />
          ) : null}
          {resendNotice ? (
            <Text style={styles.noticeText}>{resendNotice}</Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.ctaWrap}>
        <Button
          label="Sign in"
          variant="primary"
          size="lg"
          fullWidth
          loading={submitting}
          trailingIcon={
            <Ionicons
              name="arrow-forward"
              size={17}
              color={colors.accent}
            />
          }
          onPress={handleSubmit}
        />
      </View>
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
    borderCurve: "continuous",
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
  forgotText: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.muted,
  },
  errorBox: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderCurve: "continuous",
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
  noticeText: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
  },
  ctaWrap: {
    paddingTop: spacing.xs,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  footerText: {
    ...typography.caption,
    color: colors.mutedSoft,
  },
});
