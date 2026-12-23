import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Link } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { USE_PREVIEW_DATA, requestPasswordReset } from "@/api";
import { Button, Input } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { colors, fonts, hitSlop, radii, spacing, typography } from "@/theme";

const COOLDOWN_SECONDS = 60;

export default function ForgotPasswordRoute() {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setSending(true);
    try {
      if (!USE_PREVIEW_DATA) {
        await requestPasswordReset(trimmed);
      }
      setSent(true);
      setCooldown(COOLDOWN_SECONDS);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not send reset link.",
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthScreenShell
      title={sent ? "Check your email." : "Reset password."}
      subtitle={
        sent
          ? `If an account exists for ${email.trim()}, we sent a single-use reset link.`
          : "We'll send a single-use password reset link to your email."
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
      {sent ? (
        <View style={styles.sentBlock}>
          <View style={styles.medallionRow}>
            <View style={styles.medallion}>
              <Ionicons
                name="mail-unread-outline"
                size={24}
                color={colors.ink}
              />
            </View>
            <View style={styles.medallionCopy}>
              <Text style={styles.medallionTitle}>Reset link on the way</Text>
              <Text style={styles.medallionBody}>
                Tap the link on this device to choose a new password.
              </Text>
            </View>
          </View>

          <Button
            label={
              cooldown > 0 ? `Resend in ${cooldown}s` : "Send another reset link"
            }
            variant="secondary"
            size="lg"
            fullWidth
            loading={sending}
            disabled={cooldown > 0}
            onPress={handleSubmit}
          />
        </View>
      ) : (
        <>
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
            returnKeyType="done"
            onSubmitEditing={handleSubmit}
            editable={!sending}
          />
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons
                name="alert-circle-outline"
                size={17}
                color={colors.destructive}
              />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          <View style={styles.ctaWrap}>
            <Button
              label="Send reset link"
              variant="primary"
              size="lg"
              fullWidth
              loading={sending}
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
        </>
      )}
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  sentBlock: {
    gap: spacing.lg,
  },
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
  errorBox: {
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
  ctaWrap: {
    paddingTop: spacing.xs,
  },
  backLink: {
    ...typography.caption,
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
});
