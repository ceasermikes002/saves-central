import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "@/components/ui";
import { colors, fonts, radii, spacing, typography } from "@/theme";
import type { BillingFeature } from "@/types";
import { formatMonthlyPrice } from "./formatting";

export interface ProUpgradeCardProps {
  feature?: BillingFeature | "generic";
  title?: string;
  description?: string;
  priceMonthlyCents?: number;
  currency?: string;
  compact?: boolean;
  ctaLabel?: string;
  secondaryLabel?: string;
  onUpgradePress?: () => void;
  onSecondaryPress?: () => void;
}

function getDefaultCopy(
  feature: BillingFeature | "generic",
  priceLabel: string,
): { title: string; description: string; highlights: string[] } {
  switch (feature) {
    case "mobile_share":
      return {
        title: "Save from any app with Pro",
        description: `Mobile Share Sheet & quick-link saving is part of Saves Central Pro (${priceLabel}/month).`,
        highlights: [
          "Instant saving from Instagram, X, YouTube, Pinterest & TikTok",
          "200 Gemini AI searches per month",
          "Unlimited manual collections + MCP server access",
        ],
      };
    case "ai_search":
      return {
        title: "Monthly AI Search limit reached",
        description: `Upgrade to Saves Central Pro (${priceLabel}/month) for 200 Gemini AI searches every month.`,
        highlights: [
          "200 Gemini AI searches per month",
          "Unlimited manual collections",
          "Mobile Share Sheet saving & MCP access",
        ],
      };
    case "manual_collections":
      return {
        title: "Manual collection limit reached",
        description: `Free accounts include up to 5 manual collections. Upgrade to Pro (${priceLabel}/month) for unlimited collections.`,
        highlights: [
          "Unlimited manual collections across all platforms",
          "200 Gemini AI searches per month",
          "Mobile Share Sheet saving & MCP access",
        ],
      };
    default:
      return {
        title: "Unlock Saves Central Pro",
        description: `Get unlimited manual collections, 200 monthly AI searches, Mobile Share Sheet saving, and MCP access for ${priceLabel}/month.`,
        highlights: [
          "200 Gemini AI searches per month",
          "Unlimited manual collections",
          "Mobile Share Sheet saving & MCP access",
        ],
      };
  }
}

/**
 * Editorial Pro upgrade card used across gated mobile surfaces (Share Sheet,
 * AI Search quota exhaustion, and manual collection limits).
 */
export function ProUpgradeCard({
  feature = "generic",
  title,
  description,
  priceMonthlyCents = 900,
  currency = "USD",
  compact = false,
  ctaLabel = "View Pro plan",
  secondaryLabel,
  onUpgradePress,
  onSecondaryPress,
}: ProUpgradeCardProps): React.JSX.Element {
  const priceLabel = formatMonthlyPrice(priceMonthlyCents, currency);
  const defaults = getDefaultCopy(feature, priceLabel);

  const handleUpgrade = () => {
    if (onUpgradePress) {
      onUpgradePress();
      return;
    }
    router.push("/settings/billing" as never);
  };

  if (compact) {
    return (
      <View style={styles.compactCard}>
        <View style={styles.compactTop}>
          <View style={styles.proPill}>
            <Ionicons name="sparkles" size={11} color={colors.ink} />
            <Text style={styles.proPillText}>PRO</Text>
          </View>
          <Text style={styles.compactTitle}>{title ?? defaults.title}</Text>
        </View>
        <Text style={styles.compactDescription}>
          {description ?? defaults.description}
        </Text>
        <View style={styles.compactActions}>
          <Button
            label={ctaLabel}
            variant="accent"
            size="sm"
            onPress={handleUpgrade}
          />
          {secondaryLabel && onSecondaryPress ? (
            <Button
              label={secondaryLabel}
              variant="ghost"
              size="sm"
              onPress={onSecondaryPress}
            />
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.badgeRow}>
        <View style={styles.proPill}>
          <Ionicons name="sparkles" size={12} color={colors.ink} />
          <Text style={styles.proPillText}>SAVES CENTRAL PRO</Text>
        </View>
        <Text style={styles.priceBadge}>{priceLabel}/mo</Text>
      </View>

      <Text style={styles.title}>{title ?? defaults.title}</Text>
      <Text style={styles.description}>
        {description ?? defaults.description}
      </Text>

      <View style={styles.highlightList}>
        {defaults.highlights.map((item) => (
          <View key={item} style={styles.highlightRow}>
            <Ionicons
              name="checkmark-circle"
              size={16}
              color={colors.ink}
            />
            <Text style={styles.highlightText}>{item}</Text>
          </View>
        ))}
      </View>

      <View style={styles.actions}>
        <Button
          label={ctaLabel}
          variant="accent"
          size="lg"
          fullWidth
          trailingIcon={
            <Ionicons name="arrow-forward" size={17} color={colors.ink} />
          }
          onPress={handleUpgrade}
        />
        {secondaryLabel && onSecondaryPress ? (
          <Button
            label={secondaryLabel}
            variant="ghost"
            fullWidth
            onPress={onSecondaryPress}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.ink,
    padding: spacing.lg,
    gap: spacing.sm + 2,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  proPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  proPillText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.ink,
  },
  priceBadge: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  title: {
    ...typography.sectionTitle,
    fontSize: 20,
    lineHeight: 25,
    color: colors.ink,
  },
  description: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  highlightList: {
    gap: spacing.xs,
    paddingTop: 2,
  },
  highlightRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
  },
  highlightText: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
    flex: 1,
  },
  actions: {
    gap: spacing.xs,
    marginTop: 4,
  },
  compactCard: {
    backgroundColor: colors.accentTint,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.ink,
    padding: spacing.md,
    gap: spacing.xs + 2,
  },
  compactTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  compactTitle: {
    ...typography.cardTitle,
    fontSize: 15,
    color: colors.ink,
    flex: 1,
  },
  compactDescription: {
    ...typography.caption,
    color: colors.inkSecondary,
  },
  compactActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: 2,
  },
});
