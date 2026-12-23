import React, { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, Input, type InputRef } from "@/components/ui";
import { AuthScreenShell } from "@/features/auth/auth-screen-shell";
import { useAuth } from "@/state";
import { colors, radii, spacing, typography } from "@/theme";

export default function SignupRoute() {
  const router = useRouter();
  const { signUp } = useAuth();

  const emailInputRef = useRef<InputRef>(null);
  const passwordInputRef = useRef<InputRef>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const result = await signUp({
        name: name.trim() || undefined,
        email: trimmedEmail,
        password,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      if (result.requiresVerification) {
        router.replace({
          pathname: "/(auth)/verify-email",
          params: { email: result.email },
        });
        return;
      }
      router.replace("/(tabs)");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not create account.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
      setSubmitting(false);
    }
  };

  return (
    <AuthScreenShell
      title="Keep what matters."
      subtitle="Collect and search your saved posts in one calm, private space."
      activeMode="signup"
      footer={
        <View style={styles.footerRow}>
          <Ionicons
            name="lock-closed-outline"
            size={13}
            color={colors.mutedSoft}
          />
          <Text style={styles.footerText}>
            Your imported saves and collections stay private to you.
          </Text>
        </View>
      }
    >
      <Input
        label="Name"
        labelRight={<Text style={styles.optionalTag}>Optional</Text>}
        leftIcon="person-outline"
        value={name}
        onChangeText={setName}
        placeholder="Alex"
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => emailInputRef.current?.focus()}
        editable={!submitting}
      />

      <Input
        ref={emailInputRef}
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
        leftIcon="lock-closed-outline"
        value={password}
        onChangeText={setPassword}
        placeholder="At least 8 characters"
        helperText="Use at least 8 characters."
        isPassword
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={handleSubmit}
        editable={!submitting}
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
          label="Create account"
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
  optionalTag: {
    ...typography.caption,
    color: colors.mutedSoft,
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
