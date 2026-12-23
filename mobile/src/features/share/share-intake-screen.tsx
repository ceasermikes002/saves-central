import React, { useEffect, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { OTHER_COLLECTION_ID } from "@saves-central/core";
import { USE_PREVIEW_DATA } from "@/api/config";
import {
  detectPlatformFromUrl,
  extractFirstUrl,
  normalizeShareUrl,
  quickSaveUrl,
} from "@/api/share";
import { PlatformBadge } from "@/components/platforms";
import { Button, Chip, Input } from "@/components/ui";
import { useAuth, useLibrary } from "@/state";
import { colors, fonts, hitSlop, radii, spacing, typography } from "@/theme";
import type { LibraryPlatform } from "@/types";

export interface ShareIntakeScreenProps {
  initialUrl?: string;
  initialCaption?: string;
}

interface SavedConfirmation {
  itemId: string | null;
  platform: LibraryPlatform;
  canonicalUrl: string;
  collectionName: string;
  created: boolean;
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function ShareIntakeScreen({
  initialUrl,
  initialCaption,
}: ShareIntakeScreenProps): React.JSX.Element {
  const params = useLocalSearchParams<{
    url?: string | string[];
    text?: string | string[];
    caption?: string | string[];
  }>();

  const incomingRawUrl = useMemo(() => {
    const direct = initialUrl?.trim() || firstParam(params.url).trim();
    if (direct) return direct;
    const sharedText = firstParam(params.text).trim();
    return extractFirstUrl(sharedText) ?? "";
  }, [initialUrl, params.url, params.text]);

  const incomingCaption = useMemo(() => {
    const direct = initialCaption?.trim() || firstParam(params.caption).trim();
    if (direct) return direct;
    const sharedText = firstParam(params.text).trim();
    if (!sharedText || !incomingRawUrl) return "";
    return sharedText.replace(incomingRawUrl, "").trim();
  }, [initialCaption, params.caption, params.text, incomingRawUrl]);

  const { user, isPreviewMode } = useAuth();
  const { collections, refreshLibrary, createManualCollection } = useLibrary();

  const [urlInput, setUrlInput] = useState(incomingRawUrl);
  const [captionInput, setCaptionInput] = useState(incomingCaption);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(
    null,
  );
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [savingCollection, setSavingCollection] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<SavedConfirmation | null>(
    null,
  );

  useEffect(() => {
    if (incomingRawUrl) {
      setUrlInput(incomingRawUrl);
    }
  }, [incomingRawUrl]);

  useEffect(() => {
    if (incomingCaption) {
      setCaptionInput(incomingCaption);
    }
  }, [incomingCaption]);

  const detectedPlatform = useMemo(
    () => detectPlatformFromUrl(urlInput),
    [urlInput],
  );

  const platformCollections = useMemo(() => {
    if (!detectedPlatform) return [];
    return collections.filter(
      (col) =>
        col.platform === detectedPlatform && col.id !== OTHER_COLLECTION_ID,
    );
  }, [collections, detectedPlatform]);

  // Reset collection selection if the detected platform changes so we never
  // submit a collection ID belonging to a different platform.
  useEffect(() => {
    if (!selectedCollectionId) return;
    const stillValid = platformCollections.some(
      (col) => col.id === selectedCollectionId,
    );
    if (!stillValid) {
      setSelectedCollectionId(null);
    }
  }, [platformCollections, selectedCollectionId]);

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const handleCreateCollection = async () => {
    if (savingCollection || !detectedPlatform) return;
    const trimmed = newCollectionName.trim();
    if (!trimmed) return;
    setSavingCollection(true);
    setError(null);
    try {
      const created = await createManualCollection(detectedPlatform, trimmed);
      setSelectedCollectionId(created.id);
      setNewCollectionName("");
      setCreatingCollection(false);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not create collection.",
      );
    } finally {
      setSavingCollection(false);
    }
  };

  const handleSave = async () => {
    if (submitting) return;
    const normalized = normalizeShareUrl(urlInput);
    if (!normalized || !detectedPlatform) {
      setError(
        "Paste a supported Instagram, X, YouTube, Pinterest, or TikTok link.",
      );
      return;
    }

    setError(null);
    setSubmitting(true);

    const chosenCollectionName =
      platformCollections.find((col) => col.id === selectedCollectionId)?.name ??
      "Other";

    try {
      if (USE_PREVIEW_DATA || isPreviewMode) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        await refreshLibrary();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => {},
        );
        setConfirmation({
          itemId: null,
          platform: detectedPlatform,
          canonicalUrl: normalized,
          collectionName: chosenCollectionName,
          created: true,
        });
        return;
      }

      const saved = await quickSaveUrl({
        url: normalized,
        collectionId: selectedCollectionId,
        caption: captionInput,
      });
      await refreshLibrary();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setConfirmation({
        itemId: saved.item.id,
        platform: saved.item.platform,
        canonicalUrl: saved.item.canonicalUrl,
        collectionName: chosenCollectionName,
        created: saved.created,
      });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save this link right now.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForAnother = () => {
    setUrlInput("");
    setCaptionInput("");
    setSelectedCollectionId(null);
    setConfirmation(null);
    setError(null);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.topBar}>
          <View style={styles.topBarLeft}>
            <Text style={styles.topTitle}>Quick save</Text>
            <Text style={styles.topSubtitle}>
              Save a post directly into your library
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close quick save"
            hitSlop={hitSlop}
            onPress={handleClose}
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={20} color={colors.ink} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {!USE_PREVIEW_DATA && !user ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Sign in to save links</Text>
              <Text style={styles.helperText}>
                Sign in to your Saves Central account first so shared links sync
                straight into your library.
              </Text>
              <Button
                label="Sign in"
                variant="primary"
                fullWidth
                onPress={() => router.push("/(auth)/login")}
              />
            </View>
          ) : confirmation ? (
            <View style={styles.confirmationCard}>
              <View style={styles.confirmationBadgeRow}>
                <View style={styles.successIconWrap}>
                  <Ionicons
                    name="checkmark"
                    size={18}
                    color={colors.success}
                  />
                </View>
                <PlatformBadge platform={confirmation.platform} />
              </View>
              <Text style={styles.confirmationTitle}>
                {confirmation.created
                  ? "Saved to your library"
                  : "Already in your library"}
              </Text>
              <Text style={styles.confirmationUrl} numberOfLines={2}>
                {confirmation.canonicalUrl}
              </Text>
              <Text style={styles.helperText}>
                Filed in {confirmation.collectionName}.
              </Text>

              <View style={styles.confirmationActions}>
                {confirmation.itemId ? (
                  <Button
                    label="Open saved post"
                    variant="accent"
                    fullWidth
                    onPress={() =>
                      router.replace({
                        pathname: "/post/[id]",
                        params: { id: confirmation.itemId ?? "" },
                      })
                    }
                  />
                ) : null}
                <Button
                  label="Go to library"
                  variant={confirmation.itemId ? "secondary" : "primary"}
                  fullWidth
                  onPress={() => router.replace("/(tabs)")}
                />
                <Button
                  label="Save another link"
                  variant="ghost"
                  fullWidth
                  onPress={handleResetForAnother}
                />
              </View>
            </View>
          ) : (
            <>
              <View style={styles.card}>
                <Input
                  label="Post URL"
                  value={urlInput}
                  onChangeText={(text) => {
                    const extracted = extractFirstUrl(text);
                    setUrlInput(extracted ?? text);
                    setError(null);
                  }}
                  placeholder="https://instagram.com/p/... or x.com/..."
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="done"
                />

                <View style={styles.detectionRow}>
                  {detectedPlatform ? (
                    <>
                      <Text style={styles.detectionLabel}>Platform</Text>
                      <PlatformBadge platform={detectedPlatform} />
                    </>
                  ) : urlInput.trim().length > 0 ? (
                    <View style={styles.unsupportedRow}>
                      <Ionicons
                        name="information-circle-outline"
                        size={16}
                        color={colors.muted}
                      />
                      <Text style={styles.unsupportedText}>
                        Supported: Instagram, X, YouTube, Pinterest, TikTok
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.helperText}>
                      Paste a link or share one from another app to auto-detect
                      its platform.
                    </Text>
                  )}
                </View>

                <Input
                  label="Note (optional)"
                  value={captionInput}
                  onChangeText={setCaptionInput}
                  placeholder="Add context so you can find it later..."
                  multiline
                  numberOfLines={3}
                  style={styles.captionInput}
                />
              </View>

              {detectedPlatform ? (
                <View style={styles.card}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>Collection</Text>
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={hitSlop}
                      onPress={() => setCreatingCollection((prev) => !prev)}
                    >
                      <Text style={styles.newCollectionLink}>
                        {creatingCollection ? "Cancel" : "+ New"}
                      </Text>
                    </Pressable>
                  </View>

                  {creatingCollection ? (
                    <View style={styles.inlineCreateRow}>
                      <View style={styles.flex}>
                        <Input
                          value={newCollectionName}
                          onChangeText={setNewCollectionName}
                          placeholder="Collection name"
                          autoFocus
                        />
                      </View>
                      <Button
                        label="Add"
                        variant="primary"
                        size="md"
                        loading={savingCollection}
                        disabled={!newCollectionName.trim()}
                        onPress={handleCreateCollection}
                      />
                    </View>
                  ) : null}

                  <View style={styles.chipWrap}>
                    <Chip
                      label="Other (unassigned)"
                      active={selectedCollectionId === null}
                      onPress={() => setSelectedCollectionId(null)}
                    />
                    {platformCollections.map((col) => (
                      <Chip
                        key={col.id}
                        label={col.name}
                        active={selectedCollectionId === col.id}
                        accent
                        onPress={() => setSelectedCollectionId(col.id)}
                      />
                    ))}
                  </View>
                </View>
              ) : null}

              {error ? (
                <View style={styles.errorBox}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={16}
                    color={colors.destructive}
                  />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <Button
                label="Save to library"
                variant="accent"
                size="lg"
                fullWidth
                loading={submitting}
                disabled={!detectedPlatform || submitting}
                icon={
                  <Ionicons
                    name="bookmark-outline"
                    size={17}
                    color={colors.ink}
                  />
                }
                onPress={handleSave}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  topBarLeft: {
    flex: 1,
    gap: 2,
  },
  topTitle: {
    ...typography.screenTitle,
    fontSize: 24,
    lineHeight: 29,
    color: colors.ink,
  },
  topSubtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    padding: spacing.md,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  detectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 28,
  },
  detectionLabel: {
    ...typography.label,
    color: colors.muted,
  },
  unsupportedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  unsupportedText: {
    ...typography.caption,
    color: colors.muted,
    flex: 1,
  },
  helperText: {
    ...typography.caption,
    color: colors.muted,
  },
  captionInput: {
    minHeight: 72,
    textAlignVertical: "top",
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  newCollectionLink: {
    ...typography.label,
    color: colors.ink,
  },
  inlineCreateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
    backgroundColor: colors.destructiveTint,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: "#F5C2C0",
    padding: spacing.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  confirmationCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  confirmationBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  successIconWrap: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.successTint,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmationTitle: {
    ...typography.sectionTitle,
    color: colors.ink,
  },
  confirmationUrl: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.inkSecondary,
  },
  confirmationActions: {
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
});
