"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { useSharedBillingStatus } from "../hooks/use-billing-status";
import {
  syncAccountIdInUrl,
  usePlatformAccounts,
} from "../hooks/use-platform-accounts";
import {
  INSTAGRAM_MAX_IMPORT_BYTES,
  importInstagramExport,
  type InstagramImportBatch,
} from "../lib/platforms/instagram-api";
import { PLATFORM_GUIDE_VIDEOS } from "../lib/guide-videos";
import { platforms, type PlatformId } from "../platforms/platform-registry";
import { GuideVideoPlayer } from "./guide-video-player";
import { ManualImportFreshness } from "./manual-import-freshness";
import {
  AltReadOnlyBanner,
  PlatformAccountSwitcher,
} from "./platform-account-switcher";
import { PlatformIcon } from "./platforms/platform-icon";
import { PinterestImportPanel } from "./pinterest-import-panel";
import { ScrollableStage } from "./scrollable-stage";
import { TikTokImportPanel } from "./tiktok-import-panel";
import { XImportPanel } from "./x-import-panel";
import { YouTubeImportPanel } from "./youtube-import-panel";

type InstagramSlotId = "saved_posts" | "saved_collections";

interface InstagramSlotSpec {
  id: InstagramSlotId;
  expectedFilename: string;
  title: string;
  description: string;
}

const INSTAGRAM_SLOTS: readonly InstagramSlotSpec[] = [
  {
    id: "saved_posts",
    expectedFilename: "saved_posts.json",
    title: "Saved posts",
    description: "All saved posts & Reels (URLs, captions, owners)",
  },
  {
    id: "saved_collections",
    expectedFilename: "saved_collections.json",
    title: "Saved collections",
    description: "Your named collections and which posts belong to them",
  },
] as const;

interface ImportPlatformProfile {
  id: PlatformId;
  label: string;
  supported: boolean;
  subtitle: string;
  exportSteps: readonly string[];
}

const IMPORT_PROFILES: Record<PlatformId, ImportPlatformProfile> = {
  instagram: {
    id: "instagram",
    label: "Instagram",
    supported: true,
    subtitle: "2 JSON files",
    exportSteps: [
      "Open Instagram Accounts Center → Your information and permissions → Export your information.",
      "Choose Saved under Your Instagram activity and select JSON format.",
      "Unzip the download, open your_instagram_activity/saved/, and select both saved_posts.json and saved_collections.json.",
    ],
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    supported: true,
    subtitle: "JSON export",
    exportSteps: [
      "In TikTok Settings and privacy, open Account → Download your data and choose JSON format.",
      "Select Likes and Favorites (or All data), download and unzip your export, and upload user_data_tiktok.json.",
      "Imports Favorite Videos and Favorite Collection names. For private TikTok collections, videos still import into Other while collection names stay preserved (unlike public collections).",
    ],
  },
  x: {
    id: "x",
    label: "X",
    supported: true,
    subtitle: "OAuth sync",
    exportSteps: [
      "Connect your X account via OAuth 2.0 PKCE to import your existing bookmarks (up to X's 800 most recent).",
      "Saves Central syncs automatically every 14 days and supports manual refresh once every 24 hours.",
      "X Premium bookmark folders import automatically; non-Premium saves land in Other for manual collections.",
    ],
  },
  youtube: {
    id: "youtube",
    label: "YouTube",
    supported: true,
    subtitle: "Playlist sync",
    exportSteps: [
      "Copy any public or unlisted YouTube playlist URL (no Google OAuth required).",
      "Paste the URL to import video titles, channel names, descriptions, and thumbnails for instant keyword and AI search.",
      "Saves Central auto-syncs linked playlists every 7 days; Google Takeout CSV import is also available for private Watch Later.",
    ],
  },
  pinterest: {
    id: "pinterest",
    label: "Pinterest",
    supported: true,
    subtitle: "Pins HTML",
    exportSteps: [
      "Open Pinterest Settings → Privacy and data → Request your data (Pinterest exports your full account archive).",
      "Download and unzip the pinterest folder from the email link Pinterest sends.",
      "Open pinterest/pins/ and upload the numbered HTML file(s) inside (such as 0001.html).",
    ],
  },
};

const JSON_EXTENSION = ".json";
const JSON_ACCEPT = ".json,application/json";

type InstagramFileSlots = Record<InstagramSlotId, File | null>;

type ImportStage = "idle" | "importing" | "complete";

interface ImportWorkspaceProps {
  selectedPlatform: PlatformId;
  onSelectPlatform: (platform: PlatformId) => void;
  onOpenLibrary: (platform: PlatformId, accountId?: string | null) => void;
}

const IMPORT_FOOTER_COPY: Record<PlatformId, { left: string; right: string }> = {
  instagram: {
    left: "Requires saved_posts.json + saved_collections.json",
    right: "Max 50\u00A0MB combined · Re-imports keep manual categories",
  },
  x: {
    left: "OAuth 2.0 PKCE · Up to 800 most recent bookmarks on initial connect",
    right: "Auto-syncs every 14 days · Manual sync once per 24h",
  },
  youtube: {
    left: "YouTube Data API v3 · Public or unlisted playlist URLs (no OAuth required)",
    right: "Auto-syncs every 7 days · Google Takeout CSV also available for private Watch Later",
  },
  pinterest: {
    left: "Pinterest privacy archive pins/*.html (0001.html, …)",
    right: "Max 50\u00A0MB combined · Strips export IP addresses automatically",
  },
  tiktok: {
    left: "TikTok user_data_tiktok.json (Favorite Videos & Collection names)",
    right: "Max 50\u00A0MB · Likes, sounds, and hashtags skipped · Keeps manual categories",
  },
};

function getFileExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf(".");
  return dotIndex > 0 ? filename.slice(dotIndex).toLowerCase() : "";
}

function formatBytes(bytes: number): string {
  const formatter = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: bytes >= 1024 * 1024 ? 1 : 0,
  });
  if (bytes < 1024) return `${formatter.format(bytes)}\u00A0B`;
  if (bytes < 1024 * 1024) return `${formatter.format(bytes / 1024)}\u00A0KB`;
  return `${formatter.format(bytes / (1024 * 1024))}\u00A0MB`;
}

/**
 * Infers which Instagram export slot a JSON file belongs to based on Meta's standard filenames.
 */
function inferInstagramSlot(filename: string): InstagramSlotId | null {
  const lower = filename.toLowerCase();
  if (lower.includes("collection")) return "saved_collections";
  if (lower.includes("post")) return "saved_posts";
  return null;
}

function isSameFile(a: File | null, b: File | null): boolean {
  return (
    a !== null &&
    b !== null &&
    a.name === b.name &&
    a.size === b.size &&
    a.lastModified === b.lastModified
  );
}

const EMPTY_SLOTS: InstagramFileSlots = {
  saved_posts: null,
  saved_collections: null,
};

export function ImportWorkspace({
  selectedPlatform,
  onSelectPlatform,
  onOpenLibrary,
}: ImportWorkspaceProps) {
  const searchParams = useSearchParams();
  const initialAccountId =
    searchParams.get("account_id") ?? searchParams.get("accountId");

  const billing = useSharedBillingStatus();
  const accountsState = usePlatformAccounts({
    platform: selectedPlatform,
    initialAccountId,
  });
  const activeAccountId = accountsState.queryAccountId;
  const activeAccountSlot = accountsState.selectedAccount?.slot ?? "main";
  const activeAccountLabel = accountsState.selectedAccount?.label ?? "Main";
  const isAltSelected = activeAccountSlot === "alt";
  const isAltReadOnly =
    isAltSelected && billing.loaded && !billing.multiAccountEnabled;

  const dropzoneInputId = useId();
  const postsInputId = useId();
  const collectionsInputId = useId();

  const [slots, setSlots] = useState<InstagramFileSlots>(EMPTY_SLOTS);
  const [stage, setStage] = useState<ImportStage>("idle");
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InstagramImportBatch | null>(null);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const [isDragActive, setIsDragActive] = useState(false);

  const dragDepthRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const radioRefs = useRef<Partial<Record<PlatformId, HTMLButtonElement | null>>>({});

  const profile = IMPORT_PROFILES[selectedPlatform];
  const countFormatter = new Intl.NumberFormat();

  const attachedCount =
    Number(slots.saved_posts !== null) + Number(slots.saved_collections !== null);
  const totalBytes =
    (slots.saved_posts?.size ?? 0) + (slots.saved_collections?.size ?? 0);
  const remainingBytes = Math.max(0, INSTAGRAM_MAX_IMPORT_BYTES - totalBytes);
  const bothAttached =
    slots.saved_posts !== null && slots.saved_collections !== null;
  const missingSlot =
    slots.saved_posts === null
      ? INSTAGRAM_SLOTS[0]
      : slots.saved_collections === null
        ? INSTAGRAM_SLOTS[1]
        : null;

  const postsLooksWrong =
    slots.saved_posts !== null &&
    inferInstagramSlot(slots.saved_posts.name) === "saved_collections";
  const collectionsLooksWrong =
    slots.saved_collections !== null &&
    inferInstagramSlot(slots.saved_collections.name) === "saved_posts";
  const swapWarning =
    postsLooksWrong && collectionsLooksWrong
      ? "These files look swapped: saved_collections is in Saved posts and saved_posts is in Saved collections."
      : postsLooksWrong && slots.saved_posts
        ? `${slots.saved_posts.name} looks like a collections export, not saved_posts.json.`
        : collectionsLooksWrong && slots.saved_collections
          ? `${slots.saved_collections.name} looks like a posts export, not saved_collections.json.`
          : null;

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const assignFiles = useCallback(
    (incoming: FileList | File[], targetSlot?: InstagramSlotId) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      const rejected: string[] = [];
      const validFiles: File[] = [];

      for (const file of files) {
        if (getFileExtension(file.name) !== JSON_EXTENSION) {
          rejected.push(
            `${file.name} isn’t a JSON file. Select .json files from your Instagram export.`,
          );
          continue;
        }
        if (file.size === 0) {
          rejected.push(`${file.name} is empty.`);
          continue;
        }
        if (file.size > INSTAGRAM_MAX_IMPORT_BYTES) {
          rejected.push(
            `${file.name} (${formatBytes(file.size)}) exceeds the 50\u00A0MB combined upload limit.`,
          );
          continue;
        }
        validFiles.push(file);
      }

      if (validFiles.length === 0) {
        setNotice(null);
        setError(rejected[0] ?? null);
        return;
      }

      let combinedSizeError: string | null = null;
      let duplicateSlotError: string | null = null;
      let autoRoutedNotice: string | null = null;

      const next: InstagramFileSlots = { ...slots };
      let shouldUpdateSlots = true;

      if (targetSlot) {
        const picked = validFiles[0];
        const otherSlot: InstagramSlotId =
          targetSlot === "saved_posts" ? "saved_collections" : "saved_posts";
        const targetSpec =
          targetSlot === "saved_posts"
            ? INSTAGRAM_SLOTS[0]
            : INSTAGRAM_SLOTS[1];
        const otherSpec =
          otherSlot === "saved_posts"
            ? INSTAGRAM_SLOTS[0]
            : INSTAGRAM_SLOTS[1];

        if (isSameFile(picked, next[otherSlot])) {
          duplicateSlotError = `${picked.name} is already attached to ${otherSpec.title}. Select ${targetSpec.expectedFilename} for ${targetSpec.title}.`;
          shouldUpdateSlots = false;
        } else {
          // If the picked file clearly belongs in the other slot and that slot is empty,
          // place it in the right slot automatically instead of misfiling it.
          const inferred = inferInstagramSlot(picked.name);
          const resolvedSlot =
            inferred === otherSlot && next[otherSlot] === null
              ? otherSlot
              : targetSlot;
          const remainingSlot: InstagramSlotId =
            resolvedSlot === "saved_posts" ? "saved_collections" : "saved_posts";

          const projectedTotal = picked.size + (next[remainingSlot]?.size ?? 0);
          if (projectedTotal > INSTAGRAM_MAX_IMPORT_BYTES) {
            combinedSizeError = `Combined size (${formatBytes(projectedTotal)}) exceeds the 50\u00A0MB upload limit.`;
            shouldUpdateSlots = false;
          } else {
            if (resolvedSlot !== targetSlot) {
              autoRoutedNotice = `Placed ${picked.name} in ${otherSpec.title}. Still need ${targetSpec.expectedFilename}.`;
            }
            next[resolvedSlot] = picked;
          }
        }
      } else {
        const unmatched: File[] = [];
        for (const file of validFiles) {
          const inferred = inferInstagramSlot(file.name);
          if (inferred) {
            const otherSlot: InstagramSlotId =
              inferred === "saved_posts" ? "saved_collections" : "saved_posts";
            if (isSameFile(file, next[otherSlot])) {
              next[otherSlot] = null;
            }
            next[inferred] = file;
          } else {
            unmatched.push(file);
          }
        }

        for (const file of unmatched) {
          if (
            isSameFile(file, next.saved_posts) ||
            isSameFile(file, next.saved_collections)
          ) {
            duplicateSlotError = `${file.name} is already attached.`;
            continue;
          }
          if (!next.saved_posts) {
            next.saved_posts = file;
          } else if (!next.saved_collections) {
            next.saved_collections = file;
          } else {
            duplicateSlotError =
              "Both slots are already filled. Remove a file or use its Replace action to swap it.";
          }
        }

        const projectedTotal =
          (next.saved_posts?.size ?? 0) + (next.saved_collections?.size ?? 0);
        if (projectedTotal > INSTAGRAM_MAX_IMPORT_BYTES) {
          combinedSizeError = `Combined size (${formatBytes(projectedTotal)}) exceeds the 50\u00A0MB upload limit.`;
          shouldUpdateSlots = false;
        }
      }

      if (shouldUpdateSlots) {
        setSlots(next);
      }
      setNotice(autoRoutedNotice);
      setError(combinedSizeError ?? rejected[0] ?? duplicateSlotError ?? null);
    },
    [slots],
  );

  const handleSelectTargetAccount = (accountId: string) => {
    if (stage === "importing") return;
    const target = accountsState.accounts.find((a) => a.id === accountId);
    accountsState.selectAccount(accountId);
    syncAccountIdInUrl(target?.slot === "alt" ? accountId : null);
    setSlots(EMPTY_SLOTS);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setResult(null);
    setNotice(null);
    setError(null);
  };

  const handlePlatformSelect = (nextPlatform: PlatformId) => {
    if (stage === "importing") return;
    onSelectPlatform(nextPlatform);
    setError(null);
    if (stage === "complete") {
      setStage("idle");
      setSlots(EMPTY_SLOTS);
      setResult(null);
      setProgress(0);
    }
  };

  const handlePlatformKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (stage === "importing") return;
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;

    event.preventDefault();
    const nextIndex = (index + step + platforms.length) % platforms.length;
    const nextId = platforms[nextIndex].id;
    handlePlatformSelect(nextId);
    radioRefs.current[nextId]?.focus();
  };

  const handleDropzoneInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      assignFiles(event.target.files);
    }
    event.target.value = "";
  };

  const handleSlotInputChange =
    (slotId: InstagramSlotId) => (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.files) {
        assignFiles(event.target.files, slotId);
      }
      event.target.value = "";
    };

  const handleDragEnter = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    if (stage === "importing") return;
    dragDepthRef.current += 1;
    setIsDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    if (stage === "importing") return;
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragActive(false);
    if (stage === "importing") return;
    if (event.dataTransfer.files) {
      assignFiles(event.dataTransfer.files);
    }
  };

  const handleRemoveSlot = (slotId: InstagramSlotId) => {
    setSlots((current) => ({ ...current, [slotId]: null }));
    setNotice(null);
    setError(null);
  };

  const handleSwapSlots = () => {
    setSlots((current) => ({
      saved_posts: current.saved_collections,
      saved_collections: current.saved_posts,
    }));
    setNotice(null);
    setError(null);
  };

  const handleReset = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setSlots(EMPTY_SLOTS);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setResult(null);
    setNotice(null);
    setError(null);
  };

  const handleCancelImport = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
  };

  const handleStartImport = async () => {
    if (
      !slots.saved_posts ||
      !slots.saved_collections ||
      stage === "importing" ||
      isAltReadOnly
    ) {
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setNotice(null);
    setError(null);
    setResult(null);
    setStage("importing");
    setProgress(8);
    setStatusMessage("Uploading Instagram export files…");

    try {
      const batch = await importInstagramExport({
        savedPosts: slots.saved_posts,
        savedCollections: slots.saved_collections,
        accountId: activeAccountId,
        signal: controller.signal,
        onProgress: ({ phase, percent }) => {
          setProgress(percent);
          setStatusMessage(
            phase === "uploading"
              ? "Uploading Instagram export files…"
              : "Parsing posts and syncing collections…",
          );
        },
      });
      abortControllerRef.current = null;
      setResult(batch);
      setStatusRefreshKey((count) => count + 1);
      setStage("complete");
      void accountsState.refresh();
    } catch (caught) {
      abortControllerRef.current = null;
      if (caught instanceof DOMException && caught.name === "AbortError") {
        setStage("idle");
        setProgress(0);
        setStatusMessage("");
        return;
      }
      setStage("idle");
      setProgress(0);
      setStatusMessage("");
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not import your Instagram export.",
      );
    }
  };

  const slotInputIds: Record<InstagramSlotId, string> = {
    saved_posts: postsInputId,
    saved_collections: collectionsInputId,
  };

  const dropzoneTitle = isDragActive
    ? "Drop your Instagram JSON files here"
    : bothAttached
      ? "Both files attached — drop replacements to update"
      : attachedCount === 1 && missingSlot
        ? `Drop ${missingSlot.expectedFilename}, or browse`
        : "Drop both Instagram JSON files, or browse";

  const dropzoneSubtitle = bothAttached
    ? `${formatBytes(totalBytes)} of 50\u00A0MB combined limit`
    : attachedCount === 1
      ? `1 of 2 attached · ${formatBytes(remainingBytes)} remaining`
      : "Requires saved_posts.json + saved_collections.json · Up to 50\u00A0MB combined";

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <p className="section-label">Your library</p>
          <h1>Import saves</h1>
        </div>
      </header>

      <ScrollableStage
        className="viewer-stage import-stage"
        resetKey={`${selectedPlatform}:${stage}`}
        hintLabel="Scroll down for upload options and export guide"
      >
        <div className="import-workbench">
          <section className="import-section" aria-labelledby="import-platform-heading">
            <div className="import-section-header">
              <h2 id="import-platform-heading" className="import-section-title">
                Platform
              </h2>
              <span
                className="import-section-hint"
                data-platform={selectedPlatform}
              >
                {profile.label} · {profile.subtitle}
              </span>
            </div>

            <div
              className="import-platform-grid"
              role="radiogroup"
              aria-labelledby="import-platform-heading"
            >
              {platforms.map((platform, index) => {
                const isSelected = selectedPlatform === platform.id;
                const itemProfile = IMPORT_PROFILES[platform.id];
                return (
                  <button
                    key={platform.id}
                    ref={(node) => {
                      radioRefs.current[platform.id] = node;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    disabled={stage === "importing"}
                    data-slot="import-platform-option"
                    onClick={() => handlePlatformSelect(platform.id)}
                    onKeyDown={(event) => handlePlatformKeyDown(event, index)}
                    className={`import-platform-option${isSelected ? " is-selected" : ""}`}
                  >
                    <span className="import-platform-icon-wrap" aria-hidden="true">
                      <PlatformIcon platform={platform.id} />
                    </span>
                    <span className="import-platform-copy">
                      <span className="import-platform-name">{platform.label}</span>
                      <span className="import-platform-ext">
                        {itemProfile.subtitle}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            className="import-section import-account-section"
            aria-label="Target social account"
          >
            <PlatformAccountSwitcher
              platform={selectedPlatform}
              accounts={accountsState.accounts}
              selectedAccount={accountsState.selectedAccount}
              loading={accountsState.loading}
              mutating={accountsState.mutating}
              multiAccountEnabled={billing.multiAccountEnabled}
              billingLoaded={billing.loaded}
              mode="import"
              disabled={stage === "importing"}
              onSelectAccount={handleSelectTargetAccount}
              onAddAlt={accountsState.addAlt}
              onAccountCreated={(created) => syncAccountIdInUrl(created.id)}
            />
            {isAltReadOnly && accountsState.selectedAccount ? (
              <AltReadOnlyBanner
                accountLabel={accountsState.selectedAccount.label}
                context="import"
              />
            ) : null}
          </section>

          {selectedPlatform === "x" ? (
            <XImportPanel
              accountId={activeAccountId}
              accountSlot={activeAccountSlot}
              accountLabel={activeAccountLabel}
              isAltReadOnly={isAltReadOnly}
              onOpenLibrary={(platformId) =>
                onOpenLibrary(
                  platformId,
                  isAltSelected ? (accountsState.selectedAccount?.id ?? null) : null,
                )
              }
            />
          ) : selectedPlatform === "youtube" ? (
            <YouTubeImportPanel
              accountId={activeAccountId}
              accountSlot={activeAccountSlot}
              accountLabel={activeAccountLabel}
              isAltReadOnly={isAltReadOnly}
              onOpenLibrary={(platformId) =>
                onOpenLibrary(
                  platformId,
                  isAltSelected ? (accountsState.selectedAccount?.id ?? null) : null,
                )
              }
            />
          ) : selectedPlatform === "pinterest" ? (
            <PinterestImportPanel
              accountId={activeAccountId}
              accountSlot={activeAccountSlot}
              accountLabel={activeAccountLabel}
              isAltReadOnly={isAltReadOnly}
              onOpenLibrary={(platformId) =>
                onOpenLibrary(
                  platformId,
                  isAltSelected ? (accountsState.selectedAccount?.id ?? null) : null,
                )
              }
            />
          ) : selectedPlatform === "tiktok" ? (
            <TikTokImportPanel
              accountId={activeAccountId}
              accountSlot={activeAccountSlot}
              accountLabel={activeAccountLabel}
              isAltReadOnly={isAltReadOnly}
              onOpenLibrary={(platformId) =>
                onOpenLibrary(
                  platformId,
                  isAltSelected ? (accountsState.selectedAccount?.id ?? null) : null,
                )
              }
            />
          ) : !profile.supported ? (
            <section className="import-section" aria-labelledby="import-unavailable-heading">
              <div className="import-card import-unavailable-card">
                <h2 id="import-unavailable-heading" className="import-unavailable-title">
                  {profile.label} imports aren’t connected yet
                </h2>
                <p className="import-unavailable-copy">
                  Instagram, X, YouTube, and Pinterest are currently supported.{" "}
                  {profile.label} export parsing and collection syncing will
                  appear here once its importer is ready.
                </p>
                <div className="import-actions">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handlePlatformSelect("instagram")}
                    className="import-secondary-button"
                  >
                    Switch to Instagram
                  </Button>
                </div>
              </div>
            </section>
          ) : stage === "complete" && result ? (
            <section
              className="import-complete-card"
              role="status"
              aria-live="polite"
              data-success="true"
            >
              <div className="import-complete-head">
                <span className="import-complete-mark" aria-hidden="true">
                  <CheckIcon />
                </span>
                <div className="import-complete-copy">
                  <h2>Instagram library synced</h2>
                  <p>
                    Imported {countFormatter.format(result.importedItems)} saved{" "}
                    {result.importedItems === 1 ? "post" : "posts"} across{" "}
                    {countFormatter.format(result.importedCollections)}{" "}
                    {result.importedCollections === 1
                      ? "collection"
                      : "collections"}
                    . Any manual categories you created in Saves Central were
                    preserved.
                  </p>
                </div>
              </div>

              <div className="import-summary-grid" aria-label="Import summary">
                <div className="import-summary-stat">
                  <span className="import-summary-label">Saved posts</span>
                  <span className="import-summary-value">
                    {countFormatter.format(result.importedItems)}
                  </span>
                </div>
                <div className="import-summary-stat">
                  <span className="import-summary-label">Collections</span>
                  <span className="import-summary-value">
                    {countFormatter.format(result.importedCollections)}
                  </span>
                </div>
                {result.discrepancies.length > 0 && (
                  <div className="import-summary-stat">
                    <span className="import-summary-label">Skipped links</span>
                    <span className="import-summary-value">
                      {countFormatter.format(result.discrepancies.length)}
                    </span>
                  </div>
                )}
              </div>

              {result.discrepancies.length > 0 && (
                <details className="import-guide">
                  <summary className="import-guide-summary">
                    {countFormatter.format(result.discrepancies.length)}{" "}
                    collection{" "}
                    {result.discrepancies.length === 1 ? "item" : "items"} not
                    found in saved_posts.json
                  </summary>
                  <div className="import-guide-body">
                    <p className="import-discrepancy-note">
                      These links appeared in saved_collections.json without a
                      matching record in saved_posts.json, so they were skipped.
                    </p>
                    <ul className="import-discrepancy-list">
                      {result.discrepancies.slice(0, 20).map((entry, index) => (
                        <li key={`${entry.collection}:${entry.url}:${index}`}>
                          <strong>{entry.collection.trim() || "Collection"}</strong>
                          {" — "}
                          <span>{entry.url}</span>
                        </li>
                      ))}
                      {result.discrepancies.length > 20 && (
                        <li>
                          …and{" "}
                          {countFormatter.format(
                            result.discrepancies.length - 20,
                          )}{" "}
                          more
                        </li>
                      )}
                    </ul>
                  </div>
                </details>
              )}

              <div className="import-actions">
                <Button
                  type="button"
                  onClick={() =>
                    onOpenLibrary(
                      "instagram",
                      isAltSelected
                        ? (accountsState.selectedAccount?.id ?? null)
                        : null,
                    )
                  }
                  className="import-primary-button"
                >
                  Open Instagram library
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleReset}
                  className="import-secondary-button"
                >
                  Import another export
                </Button>
              </div>
            </section>
          ) : (
            <section className="import-section" aria-labelledby="import-files-heading">
              <ManualImportFreshness
                platform="instagram"
                accountId={activeAccountId}
                variant="card"
                refreshKey={statusRefreshKey}
              />

              <div className="import-section-header">
                <h2 id="import-files-heading" className="import-section-title">
                  Required export files
                </h2>
                <div className="import-format-badges">
                  <span className="import-section-hint">
                    {attachedCount} of 2 attached
                  </span>
                  <Badge variant="outline" className="import-ext-badge">
                    .json
                  </Badge>
                </div>
              </div>

              <div className="import-card">
                <label
                  htmlFor={dropzoneInputId}
                  onDragEnter={handleDragEnter}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  className={`import-dropzone${isDragActive ? " is-drag-active" : ""}${bothAttached ? " is-complete" : ""}${stage === "importing" || isAltReadOnly ? " is-disabled" : ""}`}
                >
                  <input
                    id={dropzoneInputId}
                    name="export-files"
                    type="file"
                    accept={JSON_ACCEPT}
                    multiple
                    disabled={stage === "importing" || isAltReadOnly}
                    onChange={handleDropzoneInputChange}
                    className="sr-only"
                  />
                  <span className="import-dropzone-icon" aria-hidden="true">
                    {bothAttached ? <CheckIcon /> : <UploadTrayIcon />}
                  </span>
                  <span className="import-dropzone-title">{dropzoneTitle}</span>
                  <span className="import-dropzone-subtitle">
                    {dropzoneSubtitle}
                  </span>
                </label>

                {error && (
                  <p
                    className="import-error"
                    role="alert"
                    aria-live="polite"
                    data-error="true"
                  >
                    {error}
                  </p>
                )}

                {!error && swapWarning && (
                  <div className="import-warning" role="status" aria-live="polite">
                    <span>{swapWarning}</span>
                    {bothAttached && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={handleSwapSlots}
                        className="import-warning-action"
                      >
                        Swap files
                      </Button>
                    )}
                  </div>
                )}

                {!error && !swapWarning && notice && (
                  <p className="import-notice" role="status" aria-live="polite">
                    {notice}
                  </p>
                )}

                <ul
                  className="import-file-list"
                  aria-label="Required Instagram export files"
                >
                  {INSTAGRAM_SLOTS.map((slot) => {
                    const file = slots[slot.id];
                    const inputId = slotInputIds[slot.id];
                    const nameMatchesExpected =
                      file?.name.toLowerCase() === slot.expectedFilename;
                    const looksMismatched =
                      (slot.id === "saved_posts" && postsLooksWrong) ||
                      (slot.id === "saved_collections" && collectionsLooksWrong);

                    return (
                      <li
                        key={slot.id}
                        className={`import-file-row import-slot-row${file ? " is-filled" : ""}`}
                      >
                        <input
                          id={inputId}
                          type="file"
                          accept={JSON_ACCEPT}
                          disabled={stage === "importing"}
                          onChange={handleSlotInputChange(slot.id)}
                          className="sr-only"
                        />

                        <div className="import-slot-copy">
                          <div className="import-slot-title-row">
                            <span
                              className={`import-slot-indicator${file ? " is-filled" : ""}`}
                              aria-hidden="true"
                            />
                            <span className="import-file-name">
                              {file ? file.name : slot.expectedFilename}
                            </span>
                            {file && (
                              <span className="import-file-size">
                                {formatBytes(file.size)}
                              </span>
                            )}
                          </div>
                          <span className="import-slot-desc">
                            {file
                              ? nameMatchesExpected
                                ? slot.title
                                : `${slot.title} · expected ${slot.expectedFilename}`
                              : slot.description}
                          </span>
                        </div>

                        <div className="import-file-row-actions">
                          {file ? (
                            <>
                              <Badge
                                variant={looksMismatched ? "outline" : "secondary"}
                                className={
                                  looksMismatched
                                    ? "import-warning-badge"
                                    : "import-ready-badge"
                                }
                              >
                                {looksMismatched ? "Check slot" : "Ready"}
                              </Badge>
                              <label
                                htmlFor={inputId}
                                className={`import-slot-pick-link${stage === "importing" ? " is-disabled" : ""}`}
                              >
                                Replace
                              </label>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={stage === "importing"}
                                data-slot="file-remove"
                                aria-label={`Remove ${file.name}`}
                                onClick={() => handleRemoveSlot(slot.id)}
                                className="import-remove-button"
                              >
                                <CloseIcon />
                              </Button>
                            </>
                          ) : (
                            <>
                              <Badge variant="outline" className="import-ext-badge">
                                Required
                              </Badge>
                              <label
                                htmlFor={inputId}
                                className={`import-slot-pick-button${stage === "importing" ? " is-disabled" : ""}`}
                              >
                                Choose
                              </label>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {stage === "importing" && (
                  <div
                    className="import-progress-block"
                    role="status"
                    aria-live="polite"
                  >
                    <Progress value={progress} className="import-progress">
                      <ProgressLabel className="import-progress-label">
                        <Loader
                          variant="dots"
                          size={16}
                          speed={1}
                          label={statusMessage}
                          className="import-inline-loader"
                        />
                        <span>{statusMessage}</span>
                      </ProgressLabel>
                      <ProgressValue className="import-progress-value" />
                    </Progress>
                  </div>
                )}

                <div className="import-actions">
                  {stage === "importing" ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleCancelImport}
                      className="import-secondary-button"
                    >
                      Cancel
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        disabled={!bothAttached || isAltReadOnly}
                        onClick={handleStartImport}
                        className="import-primary-button"
                      >
                        {isAltSelected
                          ? `Import to Instagram (${activeAccountLabel})`
                          : "Import to Instagram"}
                      </Button>
                      {bothAttached && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={handleSwapSlots}
                          className="import-clear-button"
                        >
                          Swap files
                        </Button>
                      )}
                      {attachedCount > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          data-slot="import-clear"
                          onClick={handleReset}
                          className="import-clear-button"
                        >
                          Clear
                        </Button>
                      )}
                      {attachedCount === 1 && missingSlot && (
                        <span className="import-missing-hint">
                          Add {missingSlot.expectedFilename} to continue
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              <details className="import-guide" open>
                <summary className="import-guide-summary">
                  Where to find both Instagram export files
                </summary>
                <div className="import-guide-video-wrap">
                  <GuideVideoPlayer
                    video={PLATFORM_GUIDE_VIDEOS.instagram}
                    variant="compact"
                    showCaption={false}
                  />
                </div>
                <ol className="import-guide-steps">
                  {profile.exportSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <p className="import-guide-body">
                  Re-importing later deduplicates automatically without
                  overwriting your custom collections.{" "}
                  <Link
                    href="/guides/export-instagram-saved-posts"
                    className="settings-inline-link"
                  >
                    Read the full Instagram export guide →
                  </Link>
                </p>
              </details>
            </section>
          )}
        </div>
      </ScrollableStage>

      <footer className="library-footer">
        <span>{IMPORT_FOOTER_COPY[selectedPlatform].left}</span>
        <span>{IMPORT_FOOTER_COPY[selectedPlatform].right}</span>
      </footer>
    </div>
  );
}

function UploadTrayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M12 4.5v10" />
      <path d="m8.25 8.25 3.75-3.75 3.75 3.75" />
      <path d="M4.5 14.75v2.5A2.75 2.75 0 0 0 7.25 20h9.5a2.75 2.75 0 0 0 2.75-2.75v-2.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M4.5 4.5 11.5 11.5" />
      <path d="M11.5 4.5 4.5 11.5" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path d="m4.75 10.5 3.5 3.5 7-7.5" />
    </svg>
  );
}
