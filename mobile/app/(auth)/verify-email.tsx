import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { USE_PREVIEW_DATA, resendVerificationEmail } from "@/api";
import { Button } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { colors, fonts, hitSlop, radii, spacing, typography } from "@/theme";

const COOLDOWN_SECONDS = 60;

export default function VerifyEmailRoute() {
  const router = useRouter();
  const { email } = useLocalSearchParams<{ email?: string }>();
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(COOLDOWN_SECONDS);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleResend = async () => {
    if (!email || sending || cooldown > 0) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      if (!USE_PREVIEW_DATA) {
        await resendVerificationEmail(email);
      }
      setCooldown(COOLDOWN_SECONDS);
      setNotice("A fresh verification email has been sent.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not resend email.",
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthScreenShell
      title="Check your inbox."
      subtitle={
        email
          ? `We sent a verification link to ${email}. Tap it on this device to verify and open Saves Central.`
          : "Open the verification link we sent to your email address."
      }
      showBackButton
      footer={
        <Link href="/(auth)/login" asChild>
          <Pressable hitSlop={hitSlop}>
            <Text style={styles.backLink}>Back to sign in</Text>
          </Pressable>
        </Link>
      }
    >
      <View style={styles.medallionRow}>
        <View style={styles.medallion}>
          <Ionicons name="mail-open-outline" size={24} color={colors.ink} />
        </View>
        <View style={styles.medallionCopy}>
          <Text style={styles.medallionTitle}>One tap to confirm</Text>
          <Text style={styles.medallionBody}>
            The link opens straight back into Saves Central and expires after 1
            hour.
          </Text>
        </View>
      </View>

      {notice ? (
        <View style={styles.noticeBanner}>
          <Ionicons
            name="checkmark-circle"
            size={18}
            color={colors.success}
          />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Ionicons
            name="alert-circle-outline"
            size={17}
            color={colors.destructive}
          />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button
          label="I already verified — Sign in"
          variant="primary"
          size="lg"
          fullWidth
          trailingIcon={
            <Ionicons name="arrow-forward" size={17} color={colors.accent} />
          }
          onPress={() => router.replace("/(auth)/login")}
        />

        <Button
          label={
            cooldown > 0
              ? `Resend in ${cooldown}s`
              : "Resend verification email"
          }
          variant="secondary"
          size="lg"
          fullWidth
          loading={sending}
          disabled={!email || cooldown > 0}
          onPress={handleResend}
        />
      </View>
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  medallionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: 16,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.line,
  },
  medallion: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderCurve: "continuous",
    backgroundColor: colors.accentTint,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  medallionCopy: {
    flex: 1,
    gap: 2,
  },
  medallionTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  medallionBody: {
    ...typography.caption,
    color: colors.muted,
  },
  noticeBanner: {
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
  noticeText: {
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
    borderCurve: "continuous",
    backgroundColor: colors.destructiveTint,
    borderWidth: 1,
    borderColor: "#F5C2C0",
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  actions: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  backLink: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
});
