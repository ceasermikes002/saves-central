import React, { useEffect, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { SITE_BASE_URL } from "@/api";
import { PlatformIcon } from "@/components/platforms";
import { Button, Input, ScreenHeader, UserAvatar } from "@/components/ui";
import { formatMonthlyPrice, ProBadge } from "@/features/billing";
import { useAuth, useBilling, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import { PLATFORMS } from "@/types";
import { AvatarCustomizerModal } from "./avatar-customizer-modal";

export function SettingsScreen() {
  const router = useRouter();
  const layout = useResponsiveLayout();
  const {
    user,
    accountOverview,
    isPreviewMode,
    signOut,
    updateName,
    updateAvatar,
    deleteUserAccount,
  } = useAuth();
  const {
    status: billingStatus,
    isPro,
    isEarlyAdopter,
    isManagedOnWeb,
    openSubscriptionManagement,
  } = useBilling();
  const { getAccountsForPlatform } = useLibrary();

  const [displayName, setDisplayName] = useState(user?.name ?? "");
  const [savingName, setSavingName] = useState(false);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteKeyword, setDeleteKeyword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(user?.name ?? "");
  }, [user?.name]);

  const initials = (user?.name?.trim() || user?.email || "SC")
    .slice(0, 2)
    .toUpperCase();

  const handleSaveName = async () => {
    setSavingName(true);
    try {
      await updateName(displayName);
      Alert.alert("Saved", "Your display name has been updated.");
    } catch (caught) {
      Alert.alert(
        "Error",
        caught instanceof Error ? caught.message : "Could not update profile.",
      );
    } finally {
      setSavingName(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    router.replace("/(auth)/login");
  };

  const handleConfirmDelete = async () => {
    if (deleteKeyword.trim() !== "DELETE") {
      setDeleteError('Type "DELETE" to confirm permanent account removal.');
      return;
    }
    if (accountOverview?.hasPassword && !isPreviewMode && !deletePassword) {
      setDeleteError("Enter your current password to confirm.");
      return;
    }

    setDeleteError(null);
    setDeleting(true);
    try {
      await deleteUserAccount(deletePassword || undefined);
      setDeleteModalOpen(false);
      router.replace("/(auth)/login");
    } catch (caught) {
      setDeleteError(
        caught instanceof Error ? caught.message : "Could not delete account.",
      );
      setDeleting(false);
    }
  };

  const stats = accountOverview?.stats;
  const totalSaves = stats
    ? stats.instagramItems +
      stats.xItems +
      stats.youtubeItems +
      stats.pinterestItems +
      stats.tiktokItems
    : null;

  const activePlatforms = PLATFORMS.filter((p) => p.importMode !== "soon");
  const frameStyle = centeredFrameStyle(layout.readingMaxWidth);

  const activeStoreSubscriptionPlatform =
    billingStatus?.subscription &&
    (billingStatus.subscription.managementPlatform === "ios" ||
      billingStatus.subscription.managementPlatform === "android") &&
    (billingStatus.subscription.status === "active" ||
      billingStatus.subscription.status === "trialing" ||
      billingStatus.subscription.status === "past_due") &&
    !billingStatus.subscription.cancelAtPeriodEnd
      ? billingStatus.subscription.managementPlatform
      : null;

  const activeStoreDisplayName =
    activeStoreSubscriptionPlatform === "ios"
      ? "App Store"
      : activeStoreSubscriptionPlatform === "android"
        ? "Google Play"
        : null;

  const handleManageStoreSubscription = async () => {
    try {
      await openSubscriptionManagement();
    } catch (caught) {
      Alert.alert(
        "Manage Subscription",
        caught instanceof Error
          ? caught.message
          : "Could not open subscription settings.",
      );
    }
  };

  const billingSubtitle = billingStatus
    ? billingStatus.subscription?.status === "past_due"
      ? "Pro · Payment issue — action needed"
      : isPro
        ? isEarlyAdopter
          ? "Early Adopter · 100% off for 1 year"
          : isManagedOnWeb
            ? "Pro · Managed on the web"
            : `Pro · ${formatMonthlyPrice(billingStatus.priceMonthlyCents, billingStatus.currency)}/mo`
        : `Free · ${billingStatus.entitlements.aiSearchUsed}/${billingStatus.entitlements.aiSearchLimit} AI searches this month`
    : "Manage your plan, usage & purchases";

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={frameStyle}>
        <ScreenHeader
          title="Settings"
          subtitle="Account & platform workspace"
        />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          frameStyle,
          { paddingHorizontal: layout.horizontalPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.profileCard}>
          <View style={styles.avatarRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Customize profile avatar"
              onPress={() => setAvatarModalOpen(true)}
              style={styles.avatarPressable}
            >
              {user ? (
                <UserAvatar user={user} size={56} />
              ) : (
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
              )}
              <View style={styles.avatarEditBadge}>
                <Ionicons name="pencil" size={11} color={colors.ink} />
              </View>
            </Pressable>
            <View style={styles.avatarInfo}>
              <View style={styles.userNameRow}>
                <Text style={styles.userName} numberOfLines={1}>
                  {user?.name?.trim() || "Saves Central member"}
                </Text>
                {isPro ? (
                  <ProBadge size="sm" earlyAdopter={isEarlyAdopter} />
                ) : null}
              </View>
              <Text style={styles.userEmail} numberOfLines={1}>
                {user?.email ?? ""}
              </Text>
            </View>
            {totalSaves !== null ? (
              <View style={styles.totalPill}>
                <Text style={styles.totalPillText}>{totalSaves} saves</Text>
              </View>
            ) : null}
          </View>

          <Input
            label="Display name"
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Your name"
          />
          <Button
            label="Save profile"
            variant="primary"
            size="sm"
            loading={savingName}
            onPress={handleSaveName}
          />
        </View>

        <Text style={styles.sectionTitle}>Plan & billing</Text>
        <View style={styles.groupCard}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Billing and Plan"
            onPress={() => router.push("/settings/billing" as never)}
            style={({ pressed }) => [
              styles.groupRow,
              pressed && styles.groupRowPressed,
            ]}
          >
            <View style={[styles.rowLeft, styles.rowLeftFlex]}>
              <View
                style={[
                  styles.platformIconBox,
                  isPro && styles.proIconBox,
                ]}
              >
                <Ionicons
                  name={isPro ? "sparkles" : "card-outline"}
                  size={16}
                  color={colors.ink}
                />
              </View>
              <View style={styles.rowLeftFlex}>
                <Text style={styles.rowTitle}>Billing & Plan</Text>
                <Text style={styles.rowSubtitle} numberOfLines={1}>
                  {billingSubtitle}
                </Text>
              </View>
            </View>
            <View style={styles.billingRowTrailing}>
              {isPro ? (
                <ProBadge size="sm" earlyAdopter={isEarlyAdopter} />
              ) : (
                <View style={styles.planBadge}>
                  <Text style={styles.planBadgeText}>FREE</Text>
                </View>
              )}
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.muted}
              />
            </View>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Platforms</Text>
        <View style={styles.groupCard}>
          {activePlatforms.map((platform, idx) => {
            const pAccounts = getAccountsForPlatform(platform.id);
            const hasAlt = pAccounts.some((acc) => acc.slot === "alt");
            return (
              <Pressable
                key={platform.id}
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: "/settings/[platform]",
                    params: { platform: platform.id },
                  })
                }
                style={({ pressed }) => [
                  styles.groupRow,
                  idx > 0 && styles.groupRowBorder,
                  pressed && styles.groupRowPressed,
                ]}
              >
                <View style={styles.rowLeft}>
                  <View style={styles.platformIconBox}>
                    <PlatformIcon
                      platform={platform.id}
                      size={16}
                      color={colors.ink}
                    />
                  </View>
                  <View>
                    <Text style={styles.rowTitle}>{platform.label}</Text>
                    <Text style={styles.rowSubtitle}>
                      {hasAlt
                        ? "2 accounts · Manage collections & labels"
                        : "Manage accounts, collections & sync"}
                    </Text>
                  </View>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={colors.muted}
                />
              </Pressable>
            );
          })}
        </View>

        <View style={styles.groupCard}>
          <Pressable
            accessibilityRole="link"
            onPress={() => {
              WebBrowser.openBrowserAsync(
                `${SITE_BASE_URL}/privacy-policy`,
              ).catch(() => {});
            }}
            style={({ pressed }) => [
              styles.groupRow,
              pressed && styles.groupRowPressed,
            ]}
          >
            <View style={styles.rowLeft}>
              <View style={styles.platformIconBox}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={16}
                  color={colors.ink}
                />
              </View>
              <View>
                <Text style={styles.rowTitle}>Privacy Policy</Text>
                <Text style={styles.rowSubtitle}>
                  How Saves Central stores your exports & tokens
                </Text>
              </View>
            </View>
            <Ionicons name="open-outline" size={17} color={colors.muted} />
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Session & data</Text>
        <View style={styles.actionsStack}>
          <Button
            label="Sign out"
            variant="secondary"
            fullWidth
            icon={
              <Ionicons name="log-out-outline" size={17} color={colors.ink} />
            }
            onPress={handleSignOut}
          />
          <Button
            label="Delete account"
            variant="destructive"
            fullWidth
            icon={
              <Ionicons
                name="trash-outline"
                size={17}
                color={colors.destructive}
              />
            }
            onPress={() => {
              setDeleteKeyword("");
              setDeletePassword("");
              setDeleteError(null);
              setDeleteModalOpen(true);
            }}
          />
        </View>
      </ScrollView>

      {user ? (
        <AvatarCustomizerModal
          visible={avatarModalOpen}
          user={user}
          onSave={updateAvatar}
          onClose={() => setAvatarModalOpen(false)}
        />
      ) : null}

      <Modal
        visible={deleteModalOpen}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setDeleteModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setDeleteModalOpen(false)}
          />
          <ScrollView
            contentContainerStyle={styles.modalScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              style={[
                styles.modalCard,
                centeredFrameStyle(layout.modalMaxWidth),
              ]}
              onPress={() => {}}
            >
              <Text style={styles.modalTitle}>Delete account permanently</Text>
              <Text style={styles.modalSubtitle}>
                This removes your profile, manual collections, and all saved
                posts. This action cannot be undone.
              </Text>
              {activeStoreDisplayName ? (
                <View style={styles.subscriptionWarningBox}>
                  <View style={styles.subscriptionWarningHeader}>
                    <Ionicons
                      name="alert-circle-outline"
                      size={17}
                      color={colors.destructive}
                    />
                    <Text style={styles.subscriptionWarningTitle}>
                      Active {activeStoreDisplayName} subscription
                    </Text>
                  </View>
                  <Text style={styles.subscriptionWarningBody}>
                    Deleting your Saves Central account does not automatically
                    cancel your {activeStoreDisplayName} subscription. Cancel it
                    in your store settings first to avoid future renewals.
                  </Text>
                  <Button
                    label="Manage Subscription"
                    variant="secondary"
                    size="sm"
                    fullWidth
                    icon={
                      <Ionicons
                        name="card-outline"
                        size={15}
                        color={colors.ink}
                      />
                    }
                    onPress={() => {
                      void handleManageStoreSubscription();
                    }}
                  />
                </View>
              ) : null}
              <Input
                label='Type "DELETE" to confirm'
                value={deleteKeyword}
                onChangeText={setDeleteKeyword}
                autoCapitalize="characters"
                placeholder="DELETE"
              />
              {accountOverview?.hasPassword && !isPreviewMode ? (
                <Input
                  label="Current password"
                  value={deletePassword}
                  onChangeText={setDeletePassword}
                  isPassword
                  placeholder="Enter your password"
                />
              ) : null}
              {deleteError ? (
                <Text style={styles.errorText}>{deleteError}</Text>
              ) : null}
              <View style={styles.modalActions}>
                <Button
                  label="Cancel"
                  variant="secondary"
                  onPress={() => setDeleteModalOpen(false)}
                  style={styles.actionFlex}
                />
                <Button
                  label="Delete forever"
                  variant="destructive"
                  loading={deleting}
                  onPress={handleConfirmDelete}
                  style={styles.actionFlex}
                />
              </View>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  profileCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.md,
  },
  avatarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  avatarPressable: {
    position: "relative",
  },
  avatarEditBadge: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1.5,
    borderColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.ink,
  },
  avatarInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  userNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  userName: {
    ...typography.cardTitle,
    color: colors.ink,
    flexShrink: 1,
  },
  userEmail: {
    ...typography.caption,
    color: colors.muted,
  },
  totalPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
  },
  totalPillText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
    marginTop: spacing.xs,
  },
  groupCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  groupRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  groupRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  groupRowPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  rowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  rowLeftFlex: {
    flex: 1,
  },
  billingRowTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  proIconBox: {
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  planBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  planBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.4,
    color: colors.ink,
  },
  platformIconBox: {
    width: 34,
    height: 34,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: {
    ...typography.bodyMedium,
    color: colors.ink,
  },
  rowSubtitle: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  actionsStack: {
    gap: spacing.xs + 2,
  },
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "center",
    padding: spacing.lg,
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  modalCard: {
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  modalSubtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  subscriptionWarningBox: {
    backgroundColor: colors.destructiveTint,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    padding: spacing.sm + 2,
    gap: spacing.xs + 2,
  },
  subscriptionWarningHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  subscriptionWarningTitle: {
    ...typography.label,
    color: colors.destructive,
    flex: 1,
  },
  subscriptionWarningBody: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 17,
    color: colors.ink,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
  },
  modalActions: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  actionFlex: {
    flex: 1,
  },
});
