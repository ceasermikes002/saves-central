import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import {
  OTHER_COLLECTION_ID,
  getBillingErrorInfo,
} from "@saves-central/core";
import { USE_PREVIEW_DATA } from "@/api/config";
import {
  moveItemToCollection,
  removeItemFromCollection,
} from "@/api/library";
import {
  detectPlatformFromUrl,
  extractFirstUrl,
  normalizeShareUrl,
  quickSaveUrl,
} from "@/api/share";
import { AccountSlotToggle } from "@/components/library";
import { PlatformBadge } from "@/components/platforms";
import { Button, Chip, Input } from "@/components/ui";
import { ProUpgradeCard } from "@/features/billing";
import { useAuth, useBilling, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  hitSlop,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import type { AccountSlot, LibraryPlatform } from "@/types";

export interface ShareIntakeScreenProps {
  initialUrl?: string;
  initialText?: string;
  initialCaption?: string;
  initialTitle?: string;
  /** When true (OS share sheet handoff), immediately saves a valid URL to Other. */
  autoSave?: boolean;
  /** True while waiting briefly for iOS Share Extension to deliver App Group data. */
  pendingShare?: boolean;
  /** Distinct token per OS share event so consecutive shares trigger fresh saves. */
  shareNonce?: string;
}

interface SavedConfirmation {
  itemId: string | null;
  platform: LibraryPlatform;
  accountId?: string;
  accountSlot: AccountSlot;
  accountLabel: string | null;
  canonicalUrl: string;
  title: string | null;
  collectionId: string | null;
  collectionName: string;
  collectionIsImported: boolean;
  note: string;
  created: boolean;
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function ShareIntakeScreen({
  initialUrl,
  initialText,
  initialCaption,
  initialTitle,
  autoSave = false,
  pendingShare = false,
  shareNonce,
}: ShareIntakeScreenProps): React.JSX.Element {
  const params = useLocalSearchParams<{
    url?: string | string[];
    text?: string | string[];
    caption?: string | string[];
    title?: string | string[];
    autoSave?: string | string[];
    pendingShare?: string | string[];
    shareNonce?: string | string[];
  }>();

  const resolvedAutoSave = autoSave || firstParam(params.autoSave) === "1";
  const resolvedPendingShare =
    pendingShare || firstParam(params.pendingShare) === "1";
  const resolvedShareNonce = shareNonce ?? firstParam(params.shareNonce);

  const incomingRawUrl = useMemo(() => {
    const direct = initialUrl?.trim() || firstParam(params.url).trim();
    if (direct) return direct;
    const sharedText = initialText?.trim() || firstParam(params.text).trim();
    return extractFirstUrl(sharedText) ?? "";
  }, [initialUrl, initialText, params.url, params.text]);

  const incomingTitle = useMemo(() => {
    const direct = initialTitle?.trim() || firstParam(params.title).trim();
    return direct || "";
  }, [initialTitle, params.title]);

  const incomingCaption = useMemo(() => {
    const direct = initialCaption?.trim() || firstParam(params.caption).trim();
    if (direct) return direct;
    // Only auto-populate the note field from raw text when not arriving via
    // instant OS share (apps like TikTok/Instagram attach boilerplate share copy).
    if (resolvedAutoSave) return "";
    const sharedText = initialText?.trim() || firstParam(params.text).trim();
    if (!sharedText || !incomingRawUrl) return "";
    return sharedText.replace(incomingRawUrl, "").trim();
  }, [
    initialCaption,
    initialText,
    params.caption,
    params.text,
    incomingRawUrl,
    resolvedAutoSave,
  ]);

  const { user, hydrated, isPreviewMode } = useAuth();
  const {
    status: billingStatus,
    loaded: billingLoaded,
    refreshBilling,
  } = useBilling();
  const layout = useResponsiveLayout();
  const {
    getAccountsForPlatform,
    getCollectionsForAccount,
    refreshLibrary,
    createManualCollection,
  } = useLibrary();

  const [urlInput, setUrlInput] = useState(incomingRawUrl);
  const [captionInput, setCaptionInput] = useState(incomingCaption);
  const [selectedAccountSlot, setSelectedAccountSlot] =
    useState<AccountSlot>("main");
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(
    null,
  );
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [savingCollection, setSavingCollection] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [pendingTimedOut, setPendingTimedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proRequiredBlocked, setProRequiredBlocked] = useState(false);
  const [collectionLimitReached, setCollectionLimitReached] = useState(false);
  const [confirmation, setConfirmation] = useState<SavedConfirmation | null>(
    null,
  );

  // Follow-up state on the saved confirmation screen (move collection / add note).
  const [movingCollectionId, setMovingCollectionId] = useState<string | null>(
    null,
  );
  const [followUpCreatingCol, setFollowUpCreatingCol] = useState(false);
  const [followUpNewColName, setFollowUpNewColName] = useState("");
  const [followUpSavingCol, setFollowUpSavingCol] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSavedFeedback, setNoteSavedFeedback] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);

  const lastAutoSaveKeyRef = useRef<string | null>(null);

  // Reset server-side 402 gate if the user upgrades to Pro and returns.
  useEffect(() => {
    if (billingStatus?.entitlements.mobileShareEnabled) {
      setProRequiredBlocked(false);
    }
  }, [billingStatus?.entitlements.mobileShareEnabled]);

  const isMobileShareGated =
    !USE_PREVIEW_DATA &&
    !isPreviewMode &&
    Boolean(user) &&
    (proRequiredBlocked ||
      (billingStatus !== null && !billingStatus.entitlements.mobileShareEnabled));

  // Sync fresh incoming share params (including consecutive shares while modal is open).
  useEffect(() => {
    if (incomingRawUrl) {
      setUrlInput(incomingRawUrl);
    }
  }, [incomingRawUrl, resolvedShareNonce]);

  useEffect(() => {
    if (incomingCaption) {
      setCaptionInput(incomingCaption);
    }
  }, [incomingCaption, resolvedShareNonce]);

  // Safety timeout for the iOS `pendingShare=1` handoff so the screen never
  // stays stuck on a spinner if the OS cancels or omits a payload.
  useEffect(() => {
    if (!resolvedPendingShare || incomingRawUrl) {
      setPendingTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setPendingTimedOut(true), 2500);
    return () => clearTimeout(timer);
  }, [resolvedPendingShare, incomingRawUrl]);

  const detectedPlatform = useMemo(
    () => detectPlatformFromUrl(urlInput),
    [urlInput],
  );

  const activePlatform = confirmation?.platform ?? detectedPlatform;

  const detectedPlatformAccounts = useMemo(
    () => (detectedPlatform ? getAccountsForPlatform(detectedPlatform) : []),
    [detectedPlatform, getAccountsForPlatform],
  );
  const detectedMainAccount = detectedPlatformAccounts.find(
    (acc) => acc.slot === "main",
  );
  const detectedAltAccount = detectedPlatformAccounts.find(
    (acc) => acc.slot === "alt",
  );
  const canPickAltAccount =
    Boolean(detectedAltAccount) &&
    (USE_PREVIEW_DATA ||
      isPreviewMode ||
      Boolean(billingStatus?.entitlements.multiAccountEnabled));

  // Fall back to Main whenever the detected platform changes to one without an Alt account.
  useEffect(() => {
    if (!canPickAltAccount && selectedAccountSlot === "alt") {
      setSelectedAccountSlot("main");
    }
  }, [canPickAltAccount, selectedAccountSlot]);

  const effectiveSelectedSlot: AccountSlot =
    canPickAltAccount && selectedAccountSlot === "alt" ? "alt" : "main";
  const selectedTargetAccount =
    effectiveSelectedSlot === "alt" ? detectedAltAccount : detectedMainAccount;
  const activeAccountId = confirmation
    ? confirmation.accountId
    : selectedTargetAccount?.id;

  const platformCollections = useMemo(() => {
    if (!activePlatform) return [];
    return getCollectionsForAccount(activePlatform, activeAccountId).filter(
      (col) => col.id !== OTHER_COLLECTION_ID,
    );
  }, [getCollectionsForAccount, activePlatform, activeAccountId]);

  // Reset collection selection if the detected platform or target account changes
  // so we never submit a collection ID belonging to another platform or account.
  useEffect(() => {
    if (confirmation || !selectedCollectionId) return;
    const stillValid = platformCollections.some(
      (col) => col.id === selectedCollectionId,
    );
    if (!stillValid) {
      setSelectedCollectionId(null);
    }
  }, [confirmation, platformCollections, selectedCollectionId]);

  const executeSave = useCallback(
    async (options: {
      rawUrl: string;
      collectionId: string | null;
      accountSlot: AccountSlot;
      accountId?: string;
      accountLabel?: string | null;
      caption?: string;
      title?: string;
      isAuto: boolean;
    }) => {
      const normalized = normalizeShareUrl(options.rawUrl);
      const platform = normalized ? detectPlatformFromUrl(normalized) : null;
      if (!normalized || !platform) {
        if (!options.isAuto) {
          setError(
            "Paste a supported Instagram, X, YouTube, Pinterest, or TikTok link.",
          );
        }
        return;
      }

      setError(null);
      setFollowUpError(null);
      setSubmitting(true);
      if (options.isAuto) {
        setAutoSaving(true);
      }

      const targetCols = getCollectionsForAccount(platform, options.accountId);
      const chosenCollectionName =
        targetCols.find((col) => col.id === options.collectionId)?.name ??
        "Other";

      try {
        if (USE_PREVIEW_DATA || isPreviewMode) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          refreshLibrary().catch(() => {});
          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});
          const savedNote = options.caption?.trim() ?? "";
          setConfirmation({
            itemId: null,
            platform,
            accountId: options.accountId,
            accountSlot: options.accountSlot,
            accountLabel: options.accountLabel ?? null,
            canonicalUrl: normalized,
            title: options.title?.trim() || null,
            collectionId: options.collectionId,
            collectionName: chosenCollectionName,
            collectionIsImported: false,
            note: savedNote,
            created: true,
          });
          setNoteDraft(savedNote);
          setNoteExpanded(false);
          setNoteSavedFeedback(false);
          return;
        }

        const saved = await quickSaveUrl({
          url: normalized,
          collectionId: options.collectionId,
          caption: options.caption,
          title: options.title,
          accountId: options.accountId,
          accountSlot: options.accountSlot,
        });
        // Refresh the library in the background so confirmation appears immediately.
        refreshLibrary().catch(() => {});
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});

        const primaryCollection = saved.item.collections[0] ?? null;
        const resolvedCollectionId =
          options.collectionId ?? primaryCollection?.id ?? null;
        const resolvedCollectionName = options.collectionId
          ? chosenCollectionName
          : (primaryCollection?.name ?? "Other");
        const resolvedNote =
          saved.item.caption?.trim() || options.caption?.trim() || "";

        setConfirmation({
          itemId: saved.item.id,
          platform: saved.item.platform,
          accountId: saved.item.platformAccountId ?? options.accountId,
          accountSlot: saved.item.accountSlot ?? options.accountSlot,
          accountLabel: saved.item.accountLabel ?? options.accountLabel ?? null,
          canonicalUrl: saved.item.canonicalUrl,
          title: saved.item.title || options.title?.trim() || null,
          collectionId: resolvedCollectionId,
          collectionName: resolvedCollectionName,
          collectionIsImported:
            !options.collectionId && primaryCollection?.source === "import",
          note: resolvedNote,
          created: saved.created,
        });
        setNoteDraft(resolvedNote);
        setNoteExpanded(false);
        setNoteSavedFeedback(false);
      } catch (caught) {
        const billingError = getBillingErrorInfo(caught);
        if (
          billingError &&
          (billingError.code === "pro_required" ||
            billingError.feature === "mobile_share" ||
            billingError.status === 402)
        ) {
          setProRequiredBlocked(true);
          setError(null);
          refreshBilling().catch(() => {});
          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Error,
          ).catch(() => {});
          return;
        }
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
        setAutoSaving(false);
      }
    },
    [getCollectionsForAccount, isPreviewMode, refreshBilling, refreshLibrary],
  );

  // Instant-save incoming OS shares straight to Other as soon as auth & billing are ready.
  useEffect(() => {
    if (!resolvedAutoSave) return;
    if (!USE_PREVIEW_DATA && !isPreviewMode && (!hydrated || !user || !billingLoaded)) {
      return;
    }
    if (isMobileShareGated) return;

    const normalized = normalizeShareUrl(incomingRawUrl);
    if (!normalized || !detectPlatformFromUrl(normalized)) return;

    const key = `${resolvedShareNonce}|${normalized}`;
    if (lastAutoSaveKeyRef.current === key) return;
    lastAutoSaveKeyRef.current = key;

    // Reset any prior confirmation if a new OS share arrives while the modal is open.
    setConfirmation(null);
    setFollowUpCreatingCol(false);
    setFollowUpNewColName("");
    void executeSave({
      rawUrl: normalized,
      collectionId: null,
      accountSlot: "main",
      caption: incomingCaption || undefined,
      title: incomingTitle || undefined,
      isAuto: true,
    });
  }, [
    resolvedAutoSave,
    resolvedShareNonce,
    hydrated,
    user,
    billingLoaded,
    isMobileShareGated,
    isPreviewMode,
    incomingRawUrl,
    incomingCaption,
    incomingTitle,
    executeSave,
  ]);

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
    } else if (!USE_PREVIEW_DATA && !user) {
      router.replace("/(auth)/login");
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
    setCollectionLimitReached(false);
    try {
      const created = await createManualCollection(
        detectedPlatform,
        trimmed,
        selectedTargetAccount?.id,
      );
      setSelectedCollectionId(created.id);
      setNewCollectionName("");
      setCreatingCollection(false);
      refreshBilling().catch(() => {});
    } catch (caught) {
      const billingError = getBillingErrorInfo(caught);
      if (billingError?.code === "manual_collection_limit_reached") {
        setCollectionLimitReached(true);
        setCreatingCollection(false);
        refreshBilling().catch(() => {});
      } else {
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not create collection.",
        );
      }
    } finally {
      setSavingCollection(false);
    }
  };

  const handleSave = async () => {
    if (submitting) return;
    await executeSave({
      rawUrl: urlInput,
      collectionId: selectedCollectionId,
      accountSlot: effectiveSelectedSlot,
      accountId: selectedTargetAccount?.id,
      accountLabel: selectedTargetAccount?.label ?? null,
      caption: captionInput,
      title: incomingTitle || undefined,
      isAuto: false,
    });
  };

  const handleFollowUpMoveCollection = async (
    targetCollectionId: string | null,
    targetCollectionName: string,
  ) => {
    if (!confirmation || movingCollectionId !== null) return;
    if (confirmation.collectionId === targetCollectionId) return;

    if (targetCollectionId === null && confirmation.collectionIsImported) {
      setFollowUpError(
        "This post is in an imported collection and cannot be moved back to Other.",
      );
      return;
    }

    const busyKey = targetCollectionId ?? OTHER_COLLECTION_ID;
    setMovingCollectionId(busyKey);
    setFollowUpError(null);

    try {
      if (!USE_PREVIEW_DATA && !isPreviewMode && confirmation.itemId) {
        if (targetCollectionId === null) {
          if (confirmation.collectionId) {
            await removeItemFromCollection(
              confirmation.platform,
              confirmation.collectionId,
              confirmation.itemId,
              confirmation.accountId,
            );
          }
        } else {
          const fromId = confirmation.collectionId ?? OTHER_COLLECTION_ID;
          await moveItemToCollection(
            confirmation.platform,
            confirmation.itemId,
            targetCollectionId,
            fromId,
            confirmation.accountId,
          );
        }
        refreshLibrary().catch(() => {});
      }

      Haptics.selectionAsync().catch(() => {});
      setConfirmation((prev) =>
        prev
          ? {
              ...prev,
              collectionId: targetCollectionId,
              collectionName: targetCollectionName,
              collectionIsImported: false,
            }
          : prev,
      );
    } catch (caught) {
      setFollowUpError(
        caught instanceof Error
          ? caught.message
          : "Could not move to that collection.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      setMovingCollectionId(null);
    }
  };

  const handleFollowUpCreateCollection = async () => {
    if (!confirmation || followUpSavingCol) return;
    const trimmed = followUpNewColName.trim();
    if (!trimmed) return;

    setFollowUpSavingCol(true);
    setFollowUpError(null);
    setCollectionLimitReached(false);
    try {
      const created = await createManualCollection(
        confirmation.platform,
        trimmed,
        confirmation.accountId,
      );
      setFollowUpNewColName("");
      setFollowUpCreatingCol(false);
      refreshBilling().catch(() => {});
      await handleFollowUpMoveCollection(created.id, created.name);
    } catch (caught) {
      const billingError = getBillingErrorInfo(caught);
      if (billingError?.code === "manual_collection_limit_reached") {
        setCollectionLimitReached(true);
        setFollowUpCreatingCol(false);
        refreshBilling().catch(() => {});
      } else {
        setFollowUpError(
          caught instanceof Error
            ? caught.message
            : "Could not create collection.",
        );
      }
    } finally {
      setFollowUpSavingCol(false);
    }
  };

  const handleSaveFollowUpNote = async () => {
    if (!confirmation || savingNote) return;
    const trimmed = noteDraft.trim();
    if (!trimmed) {
      setNoteExpanded(false);
      return;
    }

    setSavingNote(true);
    setFollowUpError(null);
    setNoteSavedFeedback(false);

    try {
      if (!USE_PREVIEW_DATA && !isPreviewMode) {
        await quickSaveUrl({
          url: confirmation.canonicalUrl,
          caption: trimmed,
          accountId: confirmation.accountId,
          accountSlot: confirmation.accountSlot,
        });
        refreshLibrary().catch(() => {});
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setConfirmation((prev) => (prev ? { ...prev, note: trimmed } : prev));
      setNoteExpanded(false);
      setNoteSavedFeedback(true);
    } catch (caught) {
      setFollowUpError(
        caught instanceof Error
          ? caught.message
          : "Could not save your note.",
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      setSavingNote(false);
    }
  };

  const handleResetForAnother = () => {
    setUrlInput("");
    setCaptionInput("");
    setSelectedAccountSlot("main");
    setSelectedCollectionId(null);
    setConfirmation(null);
    setError(null);
    setFollowUpError(null);
    setNoteExpanded(false);
    setNoteDraft("");
    setNoteSavedFeedback(false);
  };

  const frameStyle = centeredFrameStyle(layout.readingMaxWidth);
  const waitingForPendingShare =
    resolvedPendingShare && !urlInput && !pendingTimedOut && !confirmation;
  const waitingForAuth =
    !USE_PREVIEW_DATA &&
    !isPreviewMode &&
    (!hydrated || (Boolean(user) && resolvedAutoSave && !billingLoaded));

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={["top", "bottom", "left", "right"]}
    >
      <KeyboardAvoidingView
        style={[styles.flex, frameStyle]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={styles.topBar}>
          <View style={styles.topBarLeft}>
            <Text style={styles.topTitle}>
              {confirmation ? "Saved" : "Quick save"}
            </Text>
            <Text style={styles.topSubtitle}>
              {confirmation
                ? "Organize it now or head back to your apps"
                : "Save a post directly into your library"}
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
          {waitingForPendingShare || waitingForAuth ? (
            <View style={styles.statusCard}>
              <ActivityIndicator size="small" color={colors.ink} />
              <Text style={styles.statusTitle}>
                {waitingForPendingShare
                  ? "Receiving shared link…"
                  : "Checking your session…"}
              </Text>
            </View>
          ) : !USE_PREVIEW_DATA && !isPreviewMode && !user ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Sign in to save links</Text>
              <Text style={styles.helperText}>
                Sign in to your Saves Central account first so shared links sync
                straight into your library.
              </Text>
              {urlInput.trim() ? (
                <View style={styles.pendingUrlBox}>
                  {detectedPlatform ? (
                    <PlatformBadge platform={detectedPlatform} />
                  ) : null}
                  <Text style={styles.confirmationUrl} numberOfLines={2}>
                    {urlInput.trim()}
                  </Text>
                </View>
              ) : null}
              <Button
                label="Sign in"
                variant="primary"
                fullWidth
                onPress={() => router.push("/(auth)/login")}
              />
            </View>
          ) : isMobileShareGated ? (
            <>
              {urlInput.trim() ? (
                <View style={styles.pendingUrlBox}>
                  {detectedPlatform ? (
                    <PlatformBadge platform={detectedPlatform} />
                  ) : null}
                  <Text style={styles.confirmationUrl} numberOfLines={2}>
                    {urlInput.trim()}
                  </Text>
                </View>
              ) : null}
              <ProUpgradeCard
                feature="mobile_share"
                priceMonthlyCents={billingStatus?.priceMonthlyCents}
                currency={billingStatus?.currency}
                ctaLabel="Upgrade to Pro"
                secondaryLabel="Not now"
                onUpgradePress={() => {
                  router.push("/settings/billing" as never);
                }}
                onSecondaryPress={handleClose}
              />
            </>
          ) : autoSaving ? (
            <View style={styles.statusCard}>
              {detectedPlatform ? (
                <PlatformBadge platform={detectedPlatform} />
              ) : null}
              <View style={styles.statusRow}>
                <ActivityIndicator size="small" color={colors.ink} />
                <Text style={styles.statusTitle}>Saving to your library…</Text>
              </View>
              {urlInput.trim() ? (
                <Text style={styles.confirmationUrl} numberOfLines={2}>
                  {urlInput.trim()}
                </Text>
              ) : null}
            </View>
          ) : confirmation ? (
            <>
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
                  {confirmation.accountLabel &&
                  getAccountsForPlatform(confirmation.platform).some(
                    (acc) => acc.slot === "alt",
                  ) ? (
                    <View style={styles.accountBadgePill}>
                      <Text style={styles.accountBadgePillText}>
                        {confirmation.accountLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.confirmationTitle}>
                  {confirmation.created
                    ? "Saved to your library"
                    : "Already in your library"}
                </Text>
                {confirmation.title ? (
                  <Text style={styles.confirmationItemTitle} numberOfLines={2}>
                    {confirmation.title}
                  </Text>
                ) : null}
                <Text style={styles.confirmationUrl} numberOfLines={2}>
                  {confirmation.canonicalUrl}
                </Text>
                <View style={styles.filedRow}>
                  <Ionicons
                    name="folder-outline"
                    size={14}
                    color={colors.muted}
                  />
                  <Text style={styles.helperText}>
                    Filed in{" "}
                    <Text style={styles.filedName}>
                      {confirmation.collectionName}
                    </Text>
                  </Text>
                  {movingCollectionId !== null ? (
                    <ActivityIndicator size="small" color={colors.ink} />
                  ) : null}
                </View>
              </View>

              {/* Optional quick follow-up: file into a collection */}
              <View style={styles.card}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>Move to a collection</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={hitSlop}
                    onPress={() => setFollowUpCreatingCol((prev) => !prev)}
                  >
                    <Text style={styles.newCollectionLink}>
                      {followUpCreatingCol ? "Cancel" : "+ New"}
                    </Text>
                  </Pressable>
                </View>

                {followUpCreatingCol ? (
                  <View style={styles.inlineCreateRow}>
                    <View style={styles.flex}>
                      <Input
                        value={followUpNewColName}
                        onChangeText={setFollowUpNewColName}
                        placeholder="Collection name"
                        autoFocus
                      />
                    </View>
                    <Button
                      label="Add"
                      variant="primary"
                      size="md"
                      loading={followUpSavingCol}
                      disabled={!followUpNewColName.trim()}
                      onPress={handleFollowUpCreateCollection}
                    />
                  </View>
                ) : null}

                <View style={styles.chipWrap}>
                  <Chip
                    label="Other"
                    active={confirmation.collectionId === null}
                    disabled={movingCollectionId !== null}
                    onPress={() =>
                      void handleFollowUpMoveCollection(null, "Other")
                    }
                  />
                  {platformCollections.map((col) => (
                    <Chip
                      key={col.id}
                      label={col.name}
                      active={confirmation.collectionId === col.id}
                      accent
                      disabled={movingCollectionId !== null}
                      onPress={() =>
                        void handleFollowUpMoveCollection(col.id, col.name)
                      }
                    />
                  ))}
                </View>
              </View>

              {/* Optional quick follow-up: attach or edit a note */}
              <View style={styles.card}>
                {noteExpanded ? (
                  <>
                    <Input
                      label="Note"
                      value={noteDraft}
                      onChangeText={(text) => {
                        setNoteDraft(text);
                        setNoteSavedFeedback(false);
                      }}
                      placeholder="Add context so you can find it later…"
                      multiline
                      numberOfLines={3}
                      autoFocus
                      style={styles.captionInput}
                    />
                    <View style={styles.noteActionsRow}>
                      <Button
                        label="Cancel"
                        variant="ghost"
                        size="sm"
                        disabled={savingNote}
                        onPress={() => {
                          setNoteDraft(confirmation.note);
                          setNoteExpanded(false);
                        }}
                      />
                      <Button
                        label="Save note"
                        variant="primary"
                        size="sm"
                        loading={savingNote}
                        disabled={
                          savingNote ||
                          !noteDraft.trim() ||
                          noteDraft.trim() === confirmation.note
                        }
                        onPress={() => void handleSaveFollowUpNote()}
                      />
                    </View>
                  </>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setNoteDraft(confirmation.note);
                      setNoteExpanded(true);
                      setFollowUpError(null);
                    }}
                    style={styles.noteToggleRow}
                  >
                    <View style={styles.noteToggleCopy}>
                      <View style={styles.noteToggleTitleRow}>
                        <Ionicons
                          name="create-outline"
                          size={15}
                          color={colors.ink}
                        />
                        <Text style={styles.sectionTitle}>
                          {confirmation.note ? "Edit note" : "Add a note"}
                        </Text>
                        {noteSavedFeedback ? (
                          <Text style={styles.savedInlineBadge}>Saved</Text>
                        ) : null}
                      </View>
                      {confirmation.note ? (
                        <Text style={styles.notePreviewText} numberOfLines={2}>
                          {confirmation.note}
                        </Text>
                      ) : (
                        <Text style={styles.helperText}>
                          Optional — makes this post easier to search later
                        </Text>
                      )}
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.muted}
                    />
                  </Pressable>
                )}
              </View>

              {collectionLimitReached ? (
                <ProUpgradeCard
                  compact
                  feature="manual_collections"
                  priceMonthlyCents={billingStatus?.priceMonthlyCents}
                  currency={billingStatus?.currency}
                  secondaryLabel="Dismiss"
                  onSecondaryPress={() => setCollectionLimitReached(false)}
                />
              ) : null}

              {followUpError ? (
                <View style={styles.errorBox}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={16}
                    color={colors.destructive}
                  />
                  <Text style={styles.errorText}>{followUpError}</Text>
                </View>
              ) : null}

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
                  label="Done"
                  variant={confirmation.itemId ? "secondary" : "primary"}
                  fullWidth
                  onPress={handleClose}
                />
                <Button
                  label="Save another link"
                  variant="ghost"
                  fullWidth
                  onPress={handleResetForAnother}
                />
              </View>
            </>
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

                {canPickAltAccount && detectedAltAccount ? (
                  <View style={styles.accountPickerBlock}>
                    <Text style={styles.detectionLabel}>Account</Text>
                    <AccountSlotToggle
                      value={effectiveSelectedSlot}
                      onChange={setSelectedAccountSlot}
                      mainLabel={detectedMainAccount?.label || "Main"}
                      altLabel={detectedAltAccount.label || "Alt"}
                      compact
                    />
                  </View>
                ) : null}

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

              {collectionLimitReached ? (
                <ProUpgradeCard
                  compact
                  feature="manual_collections"
                  priceMonthlyCents={billingStatus?.priceMonthlyCents}
                  currency={billingStatus?.currency}
                  secondaryLabel="Dismiss"
                  onSecondaryPress={() => setCollectionLimitReached(false)}
                />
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
  statusCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    alignItems: "center",
    gap: spacing.sm,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  statusTitle: {
    ...typography.cardTitle,
    color: colors.ink,
  },
  pendingUrlBox: {
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSubtle,
    gap: spacing.xs,
    alignItems: "flex-start",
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
  accountPickerBlock: {
    gap: 6,
  },
  accountBadgePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
  },
  accountBadgePillText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.accent,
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
    gap: spacing.xs + 2,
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
  confirmationItemTitle: {
    ...typography.label,
    color: colors.ink,
  },
  confirmationUrl: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.inkSecondary,
  },
  filedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  filedName: {
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
  noteToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  noteToggleCopy: {
    flex: 1,
    gap: 3,
  },
  noteToggleTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  notePreviewText: {
    ...typography.caption,
    color: colors.inkSecondary,
  },
  savedInlineBadge: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.success,
    backgroundColor: colors.successTint,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    overflow: "hidden",
  },
  noteActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: spacing.xs,
  },
  confirmationActions: {
    gap: spacing.xs,
  },
});
