import React, { useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { SITE_BASE_URL } from "@/api/config";
import { Button } from "@/components/ui";
import { useBilling } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import {
  formatBillingDate,
  formatManagementPlatformLabel,
  formatMonthlyPrice,
  formatSubscriptionStatusLabel,
} from "./formatting";
import { ProBadge } from "./pro-badge";

interface UsageMeterProps {
  label: string;
  used: number;
  limit: number | null;
  footnote?: string | null;
}

function UsageMeter({ label, used, limit, footnote }: UsageMeterProps) {
  const ratio =
    limit && limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  const atLimit = limit !== null && used >= limit;

  return (
    <View style={styles.usageBlock}>
      <View style={styles.usageHeader}>
        <Text style={styles.usageLabel}>{label}</Text>
        <Text
          style={[
            styles.usageValue,
            atLimit && styles.usageValueLimit,
          ]}
        >
          {limit === null ? `${used} · Unlimited` : `${used} / ${limit}`}
        </Text>
      </View>
      {limit !== null ? (
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${Math.round(ratio * 100)}%` },
              atLimit && styles.progressFillLimit,
            ]}
          />
        </View>
      ) : null}
      {footnote ? <Text style={styles.usageFootnote}>{footnote}</Text> : null}
    </View>
  );
}

interface FeatureRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  badge: string;
  included: boolean;
  isFirst?: boolean;
}

function FeatureRow({
  icon,
  title,
  subtitle,
  badge,
  included,
  isFirst = false,
}: FeatureRowProps) {
  return (
    <View style={[styles.featureRow, !isFirst && styles.featureRowBorder]}>
      <View style={styles.featureLeft}>
        <View
          style={[
            styles.featureIconWrap,
            included && styles.featureIconWrapIncluded,
          ]}
        >
          <Ionicons
            name={icon}
            size={16}
            color={included ? colors.success : colors.ink}
          />
        </View>
        <View style={styles.featureCopy}>
          <Text style={styles.featureTitle}>{title}</Text>
          <Text style={styles.featureSubtitle}>{subtitle}</Text>
        </View>
      </View>
      <View
        style={[
          styles.featureBadge,
          included ? styles.featureBadgeIncluded : styles.featureBadgeLocked,
        ]}
      >
        <Text
          style={[
            styles.featureBadgeText,
            included
              ? styles.featureBadgeTextIncluded
              : styles.featureBadgeTextLocked,
          ]}
        >
          {badge}
        </Text>
      </View>
    </View>
  );
}

const PRO_BENEFITS = [
  "200 Gemini AI searches every month (vs 10 on Free)",
  "Unlimited manual collections across all 5 platforms",
  "Multiple social accounts (Main + Alt per platform)",
  "Mobile Share Sheet instant saving from any app",
  "MCP Server access for AI assistants (coming soon)",
] as const;

const PRIVACY_POLICY_URL = `${SITE_BASE_URL}/privacy-policy`;
const APPLE_STANDARD_EULA_URL =
  "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";
const GOOGLE_PLAY_TERMS_URL = "https://play.google.com/about/play-terms/";
const TERMS_OF_USE_URL =
  Platform.OS === "ios"
    ? APPLE_STANDARD_EULA_URL
    : Platform.OS === "android"
      ? GOOGLE_PLAY_TERMS_URL
      : PRIVACY_POLICY_URL;

function formatPeriodDurationLabel(periodLabel: string): string {
  switch (periodLabel) {
    case "year":
      return "1 year";
    case "week":
      return "1 week";
    default:
      return "1 month";
  }
}

function formatPeriodAdjective(periodLabel: string): string {
  switch (periodLabel) {
    case "year":
      return "Annual";
    case "week":
      return "Weekly";
    default:
      return "Monthly";
  }
}

export function BillingScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const {
    status,
    loaded,
    loading,
    purchasing,
    restoring,
    error,
    packages,
    iapAvailable,
    iapUnavailableReason,
    isPro,
    isManagedOnWeb,
    isEarlyAdopter,
    refreshBilling,
    purchasePro,
    restorePurchases,
    openSubscriptionManagement,
  } = useBilling();

  const primaryPackage = packages[0] ?? null;
  const periodLabel = primaryPackage?.periodLabel ?? "month";
  const periodDurationLabel = formatPeriodDurationLabel(periodLabel);
  const periodAdjective = formatPeriodAdjective(periodLabel);

  const monthlyPriceLabel = useMemo(() => {
    if (primaryPackage?.priceString) {
      return primaryPackage.priceString;
    }
    return formatMonthlyPrice(
      status?.priceMonthlyCents ?? 900,
      status?.currency ?? "USD",
    );
  }, [primaryPackage, status?.priceMonthlyCents, status?.currency]);

  const subscription = status?.subscription ?? null;
  const entitlements = status?.entitlements ?? null;
  const isPastDue = subscription?.status === "past_due";
  const isStoreManaged =
    subscription?.managementPlatform === "ios" ||
    subscription?.managementPlatform === "android";

  const renewalDateLabel = formatBillingDate(subscription?.currentPeriodEnd);
  const discountEndDateLabel = formatBillingDate(
    subscription?.discountEndsAt ?? subscription?.currentPeriodEnd,
  );
  const aiResetDateLabel = formatBillingDate(entitlements?.aiSearchResetsAt);

  const showNativeManageButton =
    (isPro || isPastDue) &&
    !isManagedOnWeb &&
    !isEarlyAdopter &&
    isStoreManaged;

  const autoRenewalDisclosure = useMemo(() => {
    const planSummary = `Saves Central Pro (${periodDurationLabel}, ${monthlyPriceLabel}/${periodLabel})`;
    if (Platform.OS === "ios") {
      return `${planSummary} auto-renews unless canceled at least 24 hours before the end of the current period. Payment is charged to your Apple Account at confirmation of purchase. Manage or cancel anytime in your App Store account settings.`;
    }
    if (Platform.OS === "android") {
      return `${planSummary} auto-renews unless canceled before the end of the current period. Manage or cancel anytime in your Google Play subscription settings.`;
    }
    return `${planSummary} renews automatically. Cancel anytime in your store account settings.`;
  }, [monthlyPriceLabel, periodDurationLabel, periodLabel]);

  const openExternalLegalUrl = (url: string) => {
    WebBrowser.openBrowserAsync(url).catch(() => {});
  };

  const handlePurchase = async () => {
    if (purchasing) return;
    const outcome = await purchasePro(primaryPackage ?? undefined);
    if (outcome.cancelled) return;
    if (outcome.purchased) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      Alert.alert(
        "Welcome to Pro",
        "Your Saves Central Pro plan is now active across mobile and web.",
      );
      return;
    }
    if (outcome.error) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
      Alert.alert("Purchase unavailable", outcome.error);
    }
  };

  const handleRestore = async () => {
    if (restoring) return;
    const outcome = await restorePurchases();
    Haptics.notificationAsync(
      outcome.restored
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning,
    ).catch(() => {});
    Alert.alert(
      outcome.restored ? "Purchases restored" : "Restore Purchases",
      outcome.message,
    );
  };

  const handleManageSubscription = async () => {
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

  const frameStyle = centeredFrameStyle(layout.readingMaxWidth);

  if (!loaded && loading) {
    return (
      <View style={styles.loadingState}>
        <ActivityIndicator size="small" color={colors.ink} />
        <Text style={styles.loadingText}>Loading your plan…</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        frameStyle,
        {
          paddingLeft: Math.max(layout.horizontalPadding, insets.left),
          paddingRight: Math.max(layout.horizontalPadding, insets.right),
          paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xl,
        },
      ]}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={loading && loaded}
          onRefresh={() => {
            refreshBilling().catch(() => {});
          }}
          tintColor={colors.ink}
          colors={[colors.ink]}
          progressBackgroundColor={colors.surfaceElevated}
        />
      }
    >
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Button
            label="Retry"
            variant="secondary"
            size="sm"
            onPress={() => {
              refreshBilling().catch(() => {});
            }}
          />
        </View>
      ) : null}

      {/* Current Plan Summary */}
      <View style={[styles.planCard, isPro && styles.planCardPro]}>
        <View style={styles.planTopRow}>
          {isPro ? (
            <ProBadge
              size="md"
              earlyAdopter={isEarlyAdopter}
              label={isEarlyAdopter ? "FOUNDING PRO" : "PRO PLAN"}
            />
          ) : (
            <View style={styles.planPill}>
              <Ionicons name="layers-outline" size={12} color={colors.ink} />
              <Text style={styles.planPillText}>FREE PLAN</Text>
            </View>
          )}

          {subscription ? (
            <View
              style={[
                styles.statusPill,
                subscription.status === "past_due" && styles.statusPillWarning,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  subscription.status === "past_due" &&
                    styles.statusPillTextWarning,
                ]}
              >
                {formatSubscriptionStatusLabel(
                  subscription.status,
                  subscription.cancelAtPeriodEnd,
                )}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.planHeadlineRow}>
          <Text style={styles.planTitle}>
            {isPro ? "Saves Central Pro" : "Saves Central Free"}
          </Text>
          <Text style={styles.planPrice}>
            {isPro
              ? isEarlyAdopter
                ? "$0/mo"
                : `${monthlyPriceLabel}/mo`
              : "$0/mo"}
          </Text>
        </View>

        {subscription ? (
          <View style={styles.planMetaBlock}>
            {renewalDateLabel ? (
              <Text style={styles.planMetaText}>
                {subscription.cancelAtPeriodEnd
                  ? `Pro access ends on ${renewalDateLabel}`
                  : isEarlyAdopter
                    ? `Early adopter Pro active through ${renewalDateLabel}`
                    : `Renews on ${renewalDateLabel}`}
              </Text>
            ) : null}
            <Text style={styles.planMetaSubtle}>
              Managed via{" "}
              {formatManagementPlatformLabel(subscription.managementPlatform)}
            </Text>
          </View>
        ) : (
          <Text style={styles.planMetaText}>
            Includes X OAuth bookmark sync, up to 5 manual collections, and{" "}
            {entitlements?.aiSearchLimit ?? 10} Gemini AI searches each month.
          </Text>
        )}
      </View>

      {/* Past-Due Billing Issue Banner */}
      {isPastDue && subscription ? (
        <View style={styles.pastDueCard}>
          <View style={styles.pastDueHeader}>
            <View style={styles.pastDueIcon}>
              <Ionicons
                name="alert-circle"
                size={18}
                color={colors.destructive}
              />
            </View>
            <View style={styles.flex}>
              <Text style={styles.pastDueTitle}>Payment issue detected</Text>
              <Text style={styles.pastDueSubtitle}>
                {formatManagementPlatformLabel(subscription.managementPlatform)}
              </Text>
            </View>
          </View>
          <Text style={styles.pastDueBody}>
            {isStoreManaged
              ? `We couldn't renew your Saves Central Pro subscription through ${formatManagementPlatformLabel(subscription.managementPlatform)}. Update your payment method to keep Pro access uninterrupted.`
              : "We couldn't renew your web-managed Saves Central Pro subscription. Sign in to Saves Central on the web to update your payment method."}
          </Text>
          {isStoreManaged ? (
            <Button
              label={
                subscription.managementPlatform === "ios"
                  ? "Update payment in App Store"
                  : "Update payment in Google Play"
              }
              variant="destructive"
              size="sm"
              fullWidth
              icon={
                <Ionicons
                  name="card-outline"
                  size={16}
                  color={colors.destructive}
                />
              }
              onPress={() => {
                void handleManageSubscription();
              }}
            />
          ) : null}
        </View>
      ) : null}

      {/* Early Adopter 100% 1-Year Discount Card */}
      {isEarlyAdopter && subscription ? (
        <View style={styles.earlyAdopterCard}>
          <View style={styles.earlyAdopterHeader}>
            <View style={styles.earlyAdopterIcon}>
              <Ionicons name="ribbon" size={16} color={colors.ink} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.earlyAdopterTitle}>
                Early Adopter — {subscription.discountPercent ?? 100}% off for 1
                year
              </Text>
              <Text style={styles.earlyAdopterSubtitle}>
                Thank you for joining Saves Central early.
              </Text>
            </View>
          </View>
          <Text style={styles.earlyAdopterBody}>
            Full Pro entitlements are unlocked on your account at no charge
            {discountEndDateLabel ? ` through ${discountEndDateLabel}` : ""}.
          </Text>
        </View>
      ) : null}

      {/* Cross-Platform Double-Billing Guard (Web-Managed Pro) */}
      {isPro && isManagedOnWeb ? (
        <View style={styles.webManagedCard}>
          <View style={styles.webManagedHeader}>
            <Ionicons name="globe-outline" size={18} color={colors.ink} />
            <Text style={styles.webManagedTitle}>
              Managed on the web
            </Text>
          </View>
          <Text style={styles.webManagedBody}>
            Your Pro plan is active and managed on the web. In-app purchases are
            hidden here so you are never billed twice.
          </Text>
        </View>
      ) : null}

      {/* Upgrade CTA Card (Free users only; hidden when managed on web or past due) */}
      {!isPro && !isManagedOnWeb && !isPastDue ? (
        <View style={styles.upgradeCard}>
          <View style={styles.upgradeHeader}>
            <View style={styles.upgradeTitleBlock}>
              <Text style={styles.sectionHeading}>Saves Central Pro</Text>
              <Text style={styles.upgradeDuration}>
                {periodAdjective} auto-renewing subscription ({periodDurationLabel})
              </Text>
            </View>
            <Text style={styles.upgradePrice}>
              {monthlyPriceLabel}/{periodLabel}
            </Text>
          </View>
          <Text style={styles.upgradeSubtitle}>
            Unlock mobile share saving, unlimited organization, and higher AI
            search capacity across iOS, Android, and web.
          </Text>

          <View style={styles.benefitList}>
            {PRO_BENEFITS.map((item) => (
              <View key={item} style={styles.benefitRow}>
                <Ionicons
                  name="checkmark-circle"
                  size={16}
                  color={colors.ink}
                />
                <Text style={styles.benefitText}>{item}</Text>
              </View>
            ))}
          </View>

          <Button
            label={
              purchasing
                ? "Processing…"
                : `Subscribe to Pro — ${monthlyPriceLabel}/${periodLabel}`
            }
            variant="accent"
            size="lg"
            fullWidth
            loading={purchasing}
            disabled={!iapAvailable || purchasing}
            icon={<Ionicons name="sparkles" size={16} color={colors.ink} />}
            onPress={() => {
              void handlePurchase();
            }}
          />

          {!iapAvailable ? (
            <View style={styles.unavailableBox}>
              <Ionicons
                name="information-circle-outline"
                size={16}
                color={colors.muted}
              />
              <Text style={styles.unavailableText}>
                {iapUnavailableReason ??
                  "In-app purchases are not enabled in this build yet."}
              </Text>
            </View>
          ) : null}

          {/* Subscription transparency & auto-renewal disclosure (App Store 3.1.2) */}
          <Text style={styles.disclosureText}>{autoRenewalDisclosure}</Text>

          <View style={styles.inlineLegalRow}>
            <Pressable
              accessibilityRole="link"
              onPress={() => openExternalLegalUrl(TERMS_OF_USE_URL)}
              style={styles.inlineLegalButton}
            >
              <Text style={styles.inlineLegalText}>Terms of Use</Text>
            </Pressable>
            <Text style={styles.inlineLegalDot}>·</Text>
            <Pressable
              accessibilityRole="link"
              onPress={() => openExternalLegalUrl(PRIVACY_POLICY_URL)}
              style={styles.inlineLegalButton}
            >
              <Text style={styles.inlineLegalText}>Privacy Policy</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Usage & Entitlements Breakdown */}
      {entitlements ? (
        <>
          <Text style={styles.sectionTitle}>Monthly usage</Text>
          <View style={styles.card}>
            <UsageMeter
              label="Gemini AI Search"
              used={entitlements.aiSearchUsed}
              limit={entitlements.aiSearchLimit}
              footnote={
                aiResetDateLabel
                  ? `${entitlements.aiSearchRemaining} remaining · Resets ${aiResetDateLabel}`
                  : `${entitlements.aiSearchRemaining} remaining this month`
              }
            />
            <View style={styles.divider} />
            <UsageMeter
              label="Manual collections"
              used={entitlements.manualCollectionsUsed}
              limit={entitlements.manualCollectionsLimit}
              footnote={
                entitlements.manualCollectionsLimit === null
                  ? "Unlimited manual collections on Pro"
                  : `Up to ${entitlements.manualCollectionsLimit} manual collections on Free`
              }
            />
          </View>

          <Text style={styles.sectionTitle}>Included features</Text>
          <View style={styles.featureGroup}>
            <FeatureRow
              isFirst
              icon="people-outline"
              title="Multiple Social Accounts"
              subtitle="Keep completely separate Main & Alt libraries per platform"
              badge={entitlements.multiAccountEnabled ? "Included" : "Pro"}
              included={entitlements.multiAccountEnabled}
            />
            <FeatureRow
              icon="share-outline"
              title="Mobile Share Sheet"
              subtitle="Save links directly from Instagram, X, YouTube, Pinterest & TikTok"
              badge={entitlements.mobileShareEnabled ? "Included" : "Pro"}
              included={entitlements.mobileShareEnabled}
            />
            <FeatureRow
              icon="terminal-outline"
              title="MCP Server Access"
              subtitle="Connect your saved library to Claude & AI agents"
              badge={entitlements.mcpEnabled ? "Coming soon" : "Pro · Soon"}
              included={false}
            />
            <FeatureRow
              icon="sync-outline"
              title="X OAuth Bookmark Sync"
              subtitle="Automatic 14-day X bookmark sync & archive imports"
              badge="Included Free"
              included={entitlements.xOauthEnabled}
            />
            <FeatureRow
              icon="logo-pinterest"
              title="Pinterest OAuth Sync"
              subtitle="HTML privacy archive import is live; OAuth sync pending approval"
              badge="Coming soon"
              included={false}
            />
          </View>
        </>
      ) : null}

      {/* Native Store Management & Mandatory Restore Purchases */}
      <Text style={styles.sectionTitle}>Subscription actions</Text>
      <View style={styles.actionsStack}>
        {showNativeManageButton ? (
          <Button
            label="Manage Subscription"
            variant="secondary"
            fullWidth
            icon={
              <Ionicons
                name="card-outline"
                size={17}
                color={colors.ink}
              />
            }
            onPress={() => {
              void handleManageSubscription();
            }}
          />
        ) : null}

        {/* Restore Purchases is always visible to satisfy Apple App Review guidelines */}
        <Button
          label={restoring ? "Restoring purchases…" : "Restore Purchases"}
          variant="secondary"
          fullWidth
          loading={restoring}
          icon={
            <Ionicons name="refresh-outline" size={17} color={colors.ink} />
          }
          onPress={() => {
            void handleRestore();
          }}
        />
      </View>

      <View style={styles.legalLinksContainer}>
        <Pressable
          accessibilityRole="link"
          onPress={() => openExternalLegalUrl(TERMS_OF_USE_URL)}
          style={styles.legalLinkRow}
        >
          <Text style={styles.legalLinkText}>Terms of Use</Text>
          <Ionicons name="open-outline" size={13} color={colors.muted} />
        </Pressable>
        <Text style={styles.inlineLegalDot}>·</Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => openExternalLegalUrl(PRIVACY_POLICY_URL)}
          style={styles.legalLinkRow}
        >
          <Text style={styles.legalLinkText}>Privacy Policy</Text>
          <Ionicons name="open-outline" size={13} color={colors.muted} />
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadingState: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
  },
  loadingText: {
    ...typography.caption,
    color: colors.muted,
  },
  content: {
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  flex: {
    flex: 1,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    backgroundColor: colors.destructiveTint,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  planCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  planCardPro: {
    borderColor: colors.ink,
  },
  planTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  planPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  planPillPro: {
    backgroundColor: colors.accent,
    borderColor: colors.ink,
  },
  planPillText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.ink,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.successTint,
  },
  statusPillWarning: {
    backgroundColor: colors.destructiveTint,
  },
  statusPillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.success,
  },
  statusPillTextWarning: {
    color: colors.destructive,
  },
  planHeadlineRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  planTitle: {
    ...typography.screenTitle,
    fontSize: 22,
    lineHeight: 27,
    color: colors.ink,
    flex: 1,
  },
  planPrice: {
    fontFamily: fonts.bold,
    fontSize: 18,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  planMetaBlock: {
    gap: 2,
  },
  planMetaText: {
    ...typography.caption,
    color: colors.inkSecondary,
  },
  planMetaSubtle: {
    ...typography.micro,
    color: colors.muted,
  },
  pastDueCard: {
    backgroundColor: colors.destructiveTint,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    padding: spacing.md,
    gap: spacing.sm,
  },
  pastDueHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  pastDueIcon: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    alignItems: "center",
    justifyContent: "center",
  },
  pastDueTitle: {
    ...typography.cardTitle,
    color: colors.destructive,
  },
  pastDueSubtitle: {
    ...typography.micro,
    color: colors.destructive,
  },
  pastDueBody: {
    ...typography.caption,
    color: colors.ink,
    lineHeight: 19,
  },
  earlyAdopterCard: {
    backgroundColor: colors.accentTint,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.ink,
    padding: spacing.md,
    gap: spacing.xs + 2,
  },
  earlyAdopterHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  earlyAdopterIcon: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  earlyAdopterTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  earlyAdopterSubtitle: {
    ...typography.caption,
    color: colors.inkSecondary,
  },
  earlyAdopterBody: {
    ...typography.caption,
    color: colors.ink,
  },
  webManagedCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    padding: spacing.md,
    gap: spacing.xs,
  },
  webManagedHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  webManagedTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  webManagedBody: {
    ...typography.caption,
    color: colors.inkSecondary,
    lineHeight: 19,
  },
  upgradeCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.ink,
    padding: spacing.lg,
    gap: spacing.sm + 2,
  },
  upgradeHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  upgradeTitleBlock: {
    flex: 1,
    gap: 2,
  },
  upgradeDuration: {
    ...typography.micro,
    color: colors.muted,
  },
  sectionHeading: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  upgradePrice: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  upgradeSubtitle: {
    ...typography.caption,
    color: colors.muted,
    lineHeight: 19,
  },
  benefitList: {
    gap: spacing.xs,
  },
  benefitRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
  },
  benefitText: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
    flex: 1,
  },
  unavailableBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radii.md,
    padding: spacing.sm,
  },
  unavailableText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
    flex: 1,
  },
  disclosureText: {
    ...typography.micro,
    color: colors.muted,
    lineHeight: 16,
  },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
    marginTop: spacing.xxs,
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm + 2,
  },
  usageBlock: {
    gap: 6,
  },
  usageHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  usageLabel: {
    ...typography.bodyMedium,
    color: colors.ink,
  },
  usageValue: {
    ...typography.label,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  usageValueLimit: {
    color: colors.destructive,
  },
  progressTrack: {
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSubtle,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
  },
  progressFillLimit: {
    backgroundColor: colors.destructive,
  },
  usageFootnote: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.line,
  },
  featureGroup: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  featureRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  featureLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  featureIconWrap: {
    width: 34,
    height: 34,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  featureIconWrapIncluded: {
    backgroundColor: colors.successTint,
  },
  featureCopy: {
    flex: 1,
    gap: 1,
  },
  featureTitle: {
    ...typography.bodyMedium,
    color: colors.ink,
  },
  featureSubtitle: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  featureBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  featureBadgeIncluded: {
    backgroundColor: colors.successTint,
  },
  featureBadgeLocked: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  featureBadgeText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
  },
  featureBadgeTextIncluded: {
    color: colors.success,
  },
  featureBadgeTextLocked: {
    color: colors.ink,
  },
  actionsStack: {
    gap: spacing.xs + 2,
  },
  inlineLegalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingTop: 2,
  },
  inlineLegalButton: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  inlineLegalText: {
    ...typography.micro,
    color: colors.inkSecondary,
    textDecorationLine: "underline",
  },
  inlineLegalDot: {
    ...typography.caption,
    color: colors.muted,
  },
  legalLinksContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  legalLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: spacing.xs,
  },
  legalLinkText: {
    ...typography.caption,
    color: colors.muted,
  },
});
