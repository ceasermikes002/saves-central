import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { USE_PREVIEW_DATA } from "@/api/config";
import {
  classifyInstagramFiles,
  formatDiscrepancy,
  isImportablePlatform,
  uploadPlatformArchive,
  type ImportBatchResult,
  type ImportFileAsset,
} from "@/api/imports";
import { PlatformAccountBar } from "@/components/library";
import { PlatformIcon } from "@/components/platforms";
import { Button } from "@/components/ui";
import { useBilling, useLibrary } from "@/state";
import {
  centeredFrameStyle,
  colors,
  fonts,
  hitSlop,
  platformColors,
  radii,
  spacing,
  typography,
  useResponsiveLayout,
} from "@/theme";
import type {
  AccountSlot,
  LibraryPlatform,
  PlatformImportSummary,
  PlatformMeta,
} from "@/types";

export interface ArchiveImportSheetProps {
  platform: PlatformMeta | null;
  summary?: PlatformImportSummary;
  onClose: () => void;
  onImportComplete?: (result: ImportBatchResult) => void;
}

const MIME_TYPES_BY_PLATFORM: Record<LibraryPlatform, string[]> = {
  instagram: ["application/json", "*/*"],
  youtube: ["text/csv", "text/comma-separated-values", "text/plain", "*/*"],
  pinterest: ["text/html", "*/*"],
  x: ["*/*"],
  tiktok: ["application/json", "*/*"],
};

interface PlatformImportGuide {
  acceptedFormats: string;
  instructions: string;
  pickerTitle: string;
}

const PLATFORM_GUIDES: Record<LibraryPlatform, PlatformImportGuide> = {
  instagram: {
    acceptedFormats: ".json · 2 required files",
    instructions:
      "Request your Instagram data in JSON format, unzip it, and select both saved_posts.json and saved_collections.json.",
    pickerTitle: "Choose Instagram JSON files",
  },
  youtube: {
    acceptedFormats: ".csv · playlists & videos",
    instructions:
      "Export YouTube playlists via Google Takeout, then select playlists.csv alongside any playlist video CSV files.",
    pickerTitle: "Choose YouTube CSV files",
  },
  pinterest: {
    acceptedFormats: ".html · privacy archive",
    instructions:
      "Download your Pinterest privacy data export and select the HTML files inside the pins/ folder.",
    pickerTitle: "Choose Pinterest HTML files",
  },
  tiktok: {
    acceptedFormats: ".json · TikTok data export",
    instructions:
      "Request your TikTok data in JSON format (Settings → Account → Download your data) and select user_data_tiktok.json. Note: if a TikTok collection is private, your videos still import and collection names are preserved, but the videos land in Other (unlike public collections).",
    pickerTitle: "Choose TikTok JSON file",
  },
  x: {
    acceptedFormats: "Live sync",
    instructions: "X bookmarks sync automatically from the Live sync section.",
    pickerTitle: "Choose files",
  },
};

const MAX_VISIBLE_DISCREPANCIES = 5;

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Progressive-disclosure bottom sheet for manual platform archive imports.
 * Keeps the main Sync & Import directory scannable while giving each platform
 * a focused file-selection checklist, upload progress indicator, and report.
 */
export function ArchiveImportSheet({
  platform,
  summary,
  onClose,
  onImportComplete,
}: ArchiveImportSheetProps): React.JSX.Element | null {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { status: billingStatus } = useBilling();
  const {
    getAccountsForPlatform,
    getImportSummaryForAccount,
    createAltAccount,
  } = useLibrary();

  const [targetSlot, setTargetSlot] = useState<AccountSlot>("main");
  const [addingAlt, setAddingAlt] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<ImportFileAsset[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ImportBatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDiscrepancies, setShowDiscrepancies] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Reset transient upload state whenever the user opens a different platform.
  useEffect(() => {
    setTargetSlot("main");
    setSelectedFiles([]);
    setUploading(false);
    setProgress(0);
    setResult(null);
    setError(null);
    setShowDiscrepancies(false);
  }, [platform?.id]);

  const platformId = platform?.id ?? null;
  const multiAccountEnabled = Boolean(
    billingStatus?.entitlements.multiAccountEnabled,
  );
  const platformAccounts = platformId ? getAccountsForPlatform(platformId) : [];
  const altAccount = platformAccounts.find((acc) => acc.slot === "alt");
  const effectiveSlot: AccountSlot =
    targetSlot === "alt" && !altAccount ? "main" : targetSlot;
  const targetAccount = platformAccounts.find(
    (acc) => acc.slot === effectiveSlot,
  );
  const isAltReadOnly = effectiveSlot === "alt" && !multiAccountEnabled;
  const activeSummary = platformId
    ? (getImportSummaryForAccount(platformId, targetAccount?.id) ??
      (effectiveSlot === "main" ? summary : undefined))
    : undefined;

  const instagramSlots = useMemo(
    () =>
      platformId === "instagram" ? classifyInstagramFiles(selectedFiles) : null,
    [platformId, selectedFiles],
  );

  const canUpload = useMemo(() => {
    if (
      !platformId ||
      !isImportablePlatform(platformId) ||
      uploading ||
      isAltReadOnly
    ) {
      return false;
    }
    if (platformId === "instagram") {
      return Boolean(
        instagramSlots?.savedPosts && instagramSlots?.savedCollections,
      );
    }
    return selectedFiles.length > 0;
  }, [
    platformId,
    uploading,
    isAltReadOnly,
    instagramSlots,
    selectedFiles.length,
  ]);

  if (!platform || !platformId) {
    return null;
  }

  const palette = platformColors[platformId];
  const guide = PLATFORM_GUIDES[platformId];

  const handleRequestClose = () => {
    if (uploading) {
      Alert.alert(
        "Cancel upload?",
        `Your ${platform.label} archive is still uploading.`,
        [
          { text: "Keep uploading", style: "cancel" },
          {
            text: "Cancel upload",
            style: "destructive",
            onPress: () => {
              abortRef.current?.abort();
              onClose();
            },
          },
        ],
      );
      return;
    }
    onClose();
  };

  const handleAddAlt = () => {
    if (!multiAccountEnabled) {
      onClose();
      router.push("/settings/billing" as never);
      return;
    }
    if (addingAlt) return;
    setAddingAlt(true);
    setError(null);
    createAltAccount(platformId)
      .then(() => {
        setTargetSlot("alt");
        setResult(null);
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
      })
      .catch((caught) => {
        setError(
          caught instanceof Error
            ? caught.message
            : "Could not add Alt account.",
        );
      })
      .finally(() => {
        setAddingAlt(false);
      });
  };

  const handlePickFiles = async () => {
    if (!isImportablePlatform(platformId) || uploading || isAltReadOnly) return;

    Haptics.selectionAsync().catch(() => {});
    setError(null);

    const picked = await DocumentPicker.getDocumentAsync({
      type: MIME_TYPES_BY_PLATFORM[platformId],
      multiple: true,
      copyToCacheDirectory: true,
    });

    if (picked.canceled || picked.assets.length === 0) return;

    const incoming: ImportFileAsset[] = picked.assets.map((asset) => ({
      uri: asset.uri,
      name: asset.name,
      mimeType: asset.mimeType ?? null,
      size: asset.size ?? null,
    }));

    setResult(null);
    setShowDiscrepancies(false);

    setSelectedFiles((current) => {
      if (platformId === "instagram") {
        // Merge incrementally so picking `saved_posts.json` and
        // `saved_collections.json` in separate passes keeps both slots filled.
        const merged = [...current, ...incoming];
        const slots = classifyInstagramFiles(merged);
        const next: ImportFileAsset[] = [];
        if (slots.savedPosts) next.push(slots.savedPosts);
        if (slots.savedCollections) next.push(slots.savedCollections);
        for (const extra of slots.unmatched) {
          if (!next.some((item) => item.uri === extra.uri)) {
            next.push(extra);
          }
        }
        return next;
      }

      const byName = new Map<string, ImportFileAsset>();
      for (const item of current) {
        byName.set(item.name.toLowerCase(), item);
      }
      for (const item of incoming) {
        byName.set(item.name.toLowerCase(), item);
      }
      return Array.from(byName.values());
    });
  };

  const handleRemoveFile = (uri: string) => {
    if (uploading) return;
    setSelectedFiles((current) => current.filter((item) => item.uri !== uri));
    setError(null);
  };

  const handleClearFiles = () => {
    if (uploading) return;
    setSelectedFiles([]);
    setResult(null);
    setError(null);
    setShowDiscrepancies(false);
  };

  const handleCancelUpload = () => {
    abortRef.current?.abort();
  };

  const handleUpload = async () => {
    if (!isImportablePlatform(platformId) || !canUpload) return;

    setUploading(true);
    setProgress(0);
    setError(null);
    setResult(null);
    setShowDiscrepancies(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let batchResult: ImportBatchResult;

      if (USE_PREVIEW_DATA) {
        for (const step of [0.25, 0.58, 0.88, 1]) {
          if (controller.signal.aborted) {
            throw new Error("Upload cancelled.");
          }
          setProgress(step);
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
        batchResult = {
          id: `preview-${platformId}-${Date.now()}`,
          platform: platformId,
          status: "completed",
          totalItems: selectedFiles.length * 14,
          totalCollections: Math.max(1, selectedFiles.length),
          importedItems: selectedFiles.length * 14,
          importedCollections: Math.max(1, selectedFiles.length),
          discrepancies: [],
          errorMessage: null,
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        };
      } else {
        batchResult = await uploadPlatformArchive(platformId, selectedFiles, {
          accountId: targetAccount?.id,
          onProgress: (ratio) => setProgress(ratio),
          signal: controller.signal,
        });
      }

      setResult(batchResult);
      setSelectedFiles([]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      onImportComplete?.(batchResult);
    } catch (caught) {
      const message =
        caught instanceof Error
          ? caught.message
          : `Could not upload ${platform.label} archive.`;
      setError(message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {},
      );
    } finally {
      abortRef.current = null;
      setUploading(false);
    }
  };

  const progressPercent = Math.round(progress * 100);
  const uploadPhaseLabel =
    progressPercent >= 100
      ? "Processing archive on server..."
      : `Uploading files... ${progressPercent}%`;

  const visibleDiscrepancies = result
    ? result.discrepancies.slice(0, MAX_VISIBLE_DISCREPANCIES)
    : [];
  const hiddenDiscrepancyCount = result
    ? Math.max(0, result.discrepancies.length - MAX_VISIBLE_DISCREPANCIES)
    : 0;

  return (
    <Modal
      visible={Boolean(platform)}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={handleRequestClose}
    >
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Close import sheet"
          style={styles.backdrop}
          onPress={handleRequestClose}
        />

        <View
          style={[
            styles.sheet,
            centeredFrameStyle(layout.modalMaxWidth),
            { paddingBottom: Math.max(insets.bottom, 16) + 8 },
          ]}
        >
          <View style={styles.handle} />

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerIdentity}>
              <View
                style={[
                  styles.platformTile,
                  { backgroundColor: palette.bg, borderColor: palette.border },
                ]}
              >
                <PlatformIcon
                  platform={platformId}
                  size={20}
                  color={palette.fg}
                />
              </View>
              <View style={styles.headerText}>
                <Text style={styles.title}>Import {platform.label}</Text>
                <Text style={styles.subtitle}>
                  {activeSummary && activeSummary.totalItems > 0
                    ? `${activeSummary.totalItems} saves across ${activeSummary.collectionCount} ${activeSummary.collectionCount === 1 ? "collection" : "collections"}`
                    : guide.acceptedFormats}
                </Text>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={hitSlop}
              onPress={handleRequestClose}
              style={({ pressed }) => [
                styles.closeButton,
                pressed && styles.closeButtonPressed,
              ]}
            >
              <Ionicons name="close" size={19} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Target account selector */}
            <View style={styles.accountSelectorBlock}>
              <Text style={styles.accountSelectorLabel}>Import into</Text>
              <PlatformAccountBar
                accounts={platformAccounts}
                activeSlot={effectiveSlot}
                onSelectSlot={(next) => {
                  if (uploading) return;
                  setTargetSlot(next);
                  setResult(null);
                  setError(null);
                }}
                onAddAlt={handleAddAlt}
                canAddAlt={multiAccountEnabled}
                addingAlt={addingAlt}
                compact
              />
            </View>

            {isAltReadOnly ? (
              <View style={styles.readOnlyBanner}>
                <Ionicons
                  name="lock-closed-outline"
                  size={15}
                  color={colors.ink}
                />
                <View style={styles.readOnlyCopy}>
                  <Text style={styles.readOnlyText}>
                    Read-only — renew Saves Central Pro to import new archives
                    into your Alt account. Existing saves stay readable.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      onClose();
                      router.push("/settings/billing" as never);
                    }}
                  >
                    <Text style={styles.readOnlyLink}>View Pro plan →</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* Plain-language guidance */}
            <Text style={styles.instructions}>{guide.instructions}</Text>

            {/* Tactile file dropzone */}
            <Pressable
              accessibilityRole="button"
              disabled={
                uploading || isAltReadOnly || !isImportablePlatform(platformId)
              }
              onPress={handlePickFiles}
              style={({ pressed }) => [
                styles.dropzone,
                selectedFiles.length > 0 && styles.dropzoneCompact,
                pressed && !uploading && !isAltReadOnly && styles.dropzonePressed,
                (uploading || isAltReadOnly) && styles.dropzoneDisabled,
              ]}
            >
              <View style={styles.dropzoneBadge}>
                <Ionicons
                  name="document-attach-outline"
                  size={20}
                  color={colors.ink}
                />
              </View>
              <View style={styles.dropzoneText}>
                <Text style={styles.dropzoneTitle}>
                  {selectedFiles.length > 0
                    ? platformId === "instagram"
                      ? "Add or replace files"
                      : "Add more files"
                    : guide.pickerTitle}
                </Text>
                <Text style={styles.dropzoneMeta}>{guide.acceptedFormats}</Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={colors.muted}
              />
            </Pressable>

            {/* Instagram always-visible two-file checklist */}
            {platformId === "instagram" && instagramSlots ? (
              <View style={styles.slotList}>
                <Text style={styles.slotListLabel}>Required export files</Text>
                <InstagramSlotRow
                  label="saved_posts.json"
                  file={instagramSlots.savedPosts}
                  disabled={uploading}
                  onRemove={handleRemoveFile}
                />
                <InstagramSlotRow
                  label="saved_collections.json"
                  file={instagramSlots.savedCollections}
                  disabled={uploading}
                  onRemove={handleRemoveFile}
                />
                {instagramSlots.unmatched.length > 0 ? (
                  <Text style={styles.warningText}>
                    Unrecognized file
                    {instagramSlots.unmatched.length === 1 ? "" : "s"}:{" "}
                    {instagramSlots.unmatched
                      .map((item) => item.name)
                      .join(", ")}
                    .
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Selected files queue for YouTube / Pinterest / TikTok */}
            {platformId !== "instagram" && selectedFiles.length > 0 ? (
              <View style={styles.fileList}>
                <View style={styles.fileListHeader}>
                  <Text style={styles.fileListTitle}>
                    {selectedFiles.length}{" "}
                    {selectedFiles.length === 1
                      ? "file ready"
                      : "files ready"}
                  </Text>
                  {!uploading ? (
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={hitSlop}
                      onPress={handleClearFiles}
                    >
                      <Text style={styles.clearLink}>Clear all</Text>
                    </Pressable>
                  ) : null}
                </View>

                {selectedFiles.slice(0, 5).map((file) => (
                  <View key={file.uri} style={styles.fileRow}>
                    <Ionicons
                      name="document-text-outline"
                      size={16}
                      color={colors.muted}
                    />
                    <Text style={styles.fileName} numberOfLines={1}>
                      {file.name}
                    </Text>
                    {file.size ? (
                      <Text style={styles.fileSize}>
                        {formatBytes(file.size)}
                      </Text>
                    ) : null}
                    {!uploading ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${file.name}`}
                        hitSlop={hitSlop}
                        onPress={() => handleRemoveFile(file.uri)}
                      >
                        <Ionicons
                          name="close-circle"
                          size={17}
                          color={colors.mutedSoft}
                        />
                      </Pressable>
                    ) : null}
                  </View>
                ))}

                {selectedFiles.length > 5 ? (
                  <Text style={styles.moreFilesText}>
                    +{selectedFiles.length - 5} more files queued
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Active upload progress */}
            {uploading ? (
              <View style={styles.progressBox}>
                <View style={styles.progressHeader}>
                  <Text style={styles.progressLabel}>{uploadPhaseLabel}</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={hitSlop}
                    onPress={handleCancelUpload}
                  >
                    <Text style={styles.cancelLink}>Cancel</Text>
                  </Pressable>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${Math.max(8, progressPercent)}%` },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {/* Error state */}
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

            {/* Result report */}
            {result ? (
              <View style={styles.resultBox}>
                <View style={styles.resultHeader}>
                  <Ionicons
                    name="checkmark-circle"
                    size={18}
                    color={colors.success}
                  />
                  <Text style={styles.resultTitle}>Import complete</Text>
                </View>
                <Text style={styles.resultMetrics}>
                  Imported {result.importedItems} of {result.totalItems} saves
                  across {result.importedCollections}{" "}
                  {result.importedCollections === 1
                    ? "collection"
                    : "collections"}
                  .
                </Text>

                {result.discrepancies.length > 0 ? (
                  <View style={styles.discrepancyWrap}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowDiscrepancies((prev) => !prev)}
                      style={styles.discrepancyToggle}
                    >
                      <Text style={styles.discrepancyToggleText}>
                        {result.discrepancies.length}{" "}
                        {result.discrepancies.length === 1
                          ? "note from parser"
                          : "notes from parser"}
                      </Text>
                      <Ionicons
                        name={showDiscrepancies ? "chevron-up" : "chevron-down"}
                        size={15}
                        color={colors.ink}
                      />
                    </Pressable>
                    {showDiscrepancies ? (
                      <View style={styles.discrepancyList}>
                        {visibleDiscrepancies.map((entry, idx) => (
                          <Text
                            key={`${result.id}-disc-${idx}`}
                            style={styles.discrepancyItem}
                          >
                            • {formatDiscrepancy(entry)}
                          </Text>
                        ))}
                        {hiddenDiscrepancyCount > 0 ? (
                          <Text style={styles.discrepancyMore}>
                            +{hiddenDiscrepancyCount} additional notes
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          {/* Sticky thumb-zone action bar */}
          <View style={styles.footer}>
            {result && selectedFiles.length === 0 ? (
              <Button
                label="Done"
                variant="primary"
                size="lg"
                fullWidth
                onPress={onClose}
              />
            ) : (
              <Button
                label={
                  uploading
                    ? "Importing..."
                    : selectedFiles.length > 0
                      ? altAccount
                        ? `Import to ${targetAccount?.label || (effectiveSlot === "alt" ? "Alt" : "Main")}`
                        : `Import ${platform.label} saves`
                      : guide.pickerTitle
                }
                variant={selectedFiles.length > 0 ? "primary" : "secondary"}
                size="lg"
                fullWidth
                loading={uploading}
                disabled={
                  isAltReadOnly ||
                  (selectedFiles.length > 0
                    ? !canUpload
                    : !isImportablePlatform(platformId))
                }
                trailingIcon={
                  selectedFiles.length > 0 && canUpload ? (
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={colors.accent}
                    />
                  ) : undefined
                }
                onPress={
                  selectedFiles.length > 0 ? handleUpload : handlePickFiles
                }
              />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function InstagramSlotRow({
  label,
  file,
  disabled,
  onRemove,
}: {
  label: string;
  file: ImportFileAsset | null;
  disabled: boolean;
  onRemove: (uri: string) => void;
}) {
  return (
    <View style={styles.fileRow}>
      <Ionicons
        name={file ? "checkmark-circle" : "ellipse-outline"}
        size={17}
        color={file ? colors.success : colors.mutedSoft}
      />
      <Text
        style={[styles.fileName, !file && styles.fileNameMissing]}
        numberOfLines={1}
      >
        {file ? file.name : label}
      </Text>
      {file ? (
        !disabled ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${file.name}`}
            hitSlop={hitSlop}
            onPress={() => onRemove(file.uri)}
          >
            <Ionicons name="close-circle" size={17} color={colors.mutedSoft} />
          </Pressable>
        ) : null
      ) : (
        <Text style={styles.requiredPill}>Required</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderCurve: "continuous",
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    maxHeight: "86%",
    gap: spacing.md,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.lineStrong,
    marginBottom: 4,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  headerIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  platformTile: {
    width: 44,
    height: 44,
    borderRadius: 13,
    borderCurve: "continuous",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...typography.sectionTitle,
    fontSize: 19,
    color: colors.ink,
  },
  subtitle: {
    ...typography.caption,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonPressed: {
    backgroundColor: colors.line,
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    gap: spacing.md,
    paddingBottom: spacing.xs,
  },
  accountSelectorBlock: {
    gap: 6,
  },
  accountSelectorLabel: {
    ...typography.micro,
    fontFamily: fonts.semibold,
    color: colors.muted,
  },
  readOnlyBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: 14,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  readOnlyCopy: {
    flex: 1,
    gap: 4,
  },
  readOnlyText: {
    ...typography.caption,
    fontSize: 12.5,
    color: colors.inkSecondary,
    lineHeight: 18,
  },
  readOnlyLink: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: colors.ink,
  },
  instructions: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
  },
  dropzone: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceSubtle,
  },
  dropzoneCompact: {
    paddingVertical: spacing.sm + 2,
  },
  dropzonePressed: {
    borderColor: colors.ink,
    backgroundColor: colors.accentTint,
  },
  dropzoneDisabled: {
    opacity: 0.55,
  },
  dropzoneBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderCurve: "continuous",
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  dropzoneText: {
    flex: 1,
    gap: 2,
  },
  dropzoneTitle: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.ink,
  },
  dropzoneMeta: {
    ...typography.caption,
    fontSize: 12,
    color: colors.muted,
  },
  slotList: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.sm + 2,
    gap: spacing.xs + 2,
  },
  slotListLabel: {
    ...typography.micro,
    fontFamily: fonts.semibold,
    color: colors.muted,
  },
  fileList: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.sm + 2,
    gap: 8,
  },
  fileListHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  fileListTitle: {
    ...typography.micro,
    fontFamily: fonts.semibold,
    color: colors.inkSecondary,
  },
  clearLink: {
    ...typography.micro,
    fontFamily: fonts.semibold,
    color: colors.muted,
  },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  fileName: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
    flex: 1,
  },
  fileNameMissing: {
    color: colors.muted,
    fontFamily: fonts.regular,
  },
  requiredPill: {
    ...typography.micro,
    color: colors.mutedSoft,
  },
  fileSize: {
    ...typography.micro,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  moreFilesText: {
    ...typography.micro,
    color: colors.muted,
  },
  warningText: {
    ...typography.micro,
    color: colors.destructive,
  },
  progressBox: {
    gap: 7,
    padding: spacing.sm + 2,
    borderRadius: 14,
    borderCurve: "continuous",
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.line,
  },
  progressHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  progressLabel: {
    ...typography.caption,
    fontFamily: fonts.medium,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  cancelLink: {
    ...typography.caption,
    fontFamily: fonts.semibold,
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
    backgroundColor: colors.accent,
    borderRightWidth: 1,
    borderRightColor: colors.ink,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
    backgroundColor: colors.destructiveTint,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: "#F5C2C0",
    padding: spacing.sm + 2,
  },
  errorText: {
    ...typography.caption,
    color: colors.destructive,
    flex: 1,
  },
  resultBox: {
    backgroundColor: colors.successTint,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: "#C6F0D8",
    padding: spacing.sm + 2,
    gap: 4,
  },
  resultHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  resultTitle: {
    ...typography.label,
    color: colors.success,
  },
  resultMetrics: {
    ...typography.caption,
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  discrepancyWrap: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#B7E4CA",
    gap: 4,
  },
  discrepancyToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  discrepancyToggleText: {
    ...typography.micro,
    fontFamily: fonts.semibold,
    color: colors.ink,
  },
  discrepancyList: {
    gap: 3,
    paddingTop: 2,
  },
  discrepancyItem: {
    ...typography.micro,
    color: colors.inkSecondary,
  },
  discrepancyMore: {
    ...typography.micro,
    color: colors.muted,
    fontFamily: fonts.semibold,
  },
  footer: {
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
});
