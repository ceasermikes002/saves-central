"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  YOUTUBE_MAX_IMPORT_BYTES,
  YOUTUBE_MAX_IMPORT_FILES,
  addYouTubeSyncedPlaylist,
  getYouTubeSyncStatus,
  importYouTubeExport,
  removeYouTubeSyncedPlaylist,
  syncAllYouTubePlaylists,
  syncYouTubePlaylist,
  type YouTubeImportBatch,
  type YouTubeSyncStatus,
  type YouTubeSyncedPlaylist,
} from "../lib/platforms/youtube-api";
import { PLATFORM_GUIDE_VIDEOS } from "../lib/guide-videos";
import type { AccountSlot } from "../lib/saved-library-types";
import type { PlatformId } from "../platforms/platform-registry";
import { GuideVideoPlayer } from "./guide-video-player";
import { ManualImportFreshness } from "./manual-import-freshness";

const CSV_EXTENSION = ".csv";
const CSV_ACCEPT = ".csv,text/csv";

const YOUTUBE_EXPORT_STEPS: readonly string[] = [
  "Open takeout.google.com, click Deselect all, scroll to YouTube and YouTube Music, and check it.",
  "Click All YouTube data included → Deselect all → select playlists → OK, then create and download your export.",
  "Unzip the archive, open Takeout/YouTube and YouTube Music/playlists/, and select playlists.csv along with every *-videos.csv file you want to import (such as Watch later-videos.csv).",
];

type ImportStage = "idle" | "importing" | "complete";

type SyncBusyAction =
  | { type: "add" }
  | { type: "sync-all" }
  | { type: "sync-one"; id: string }
  | { type: "remove"; id: string }
  | null;

interface YouTubeImportPanelProps {
  onOpenLibrary: (platform: PlatformId) => void;
  accountId?: string | null;
  accountSlot?: AccountSlot;
  accountLabel?: string;
  isAltReadOnly?: boolean;
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function formatRemainingCooldown(iso: string | null): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return null;
  const mins = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return hours >= 1
    ? remMins > 0
      ? `${hours}h ${remMins}m`
      : `${hours}h`
    : `${mins}m`;
}

function formatPrivacyLabel(privacyStatus: string | null): string | null {
  if (!privacyStatus) return null;
  const normalized = privacyStatus.trim().toLowerCase();
  if (normalized === "public") return "Public";
  if (normalized === "unlisted") return "Unlisted";
  if (normalized === "private") return "Private";
  return null;
}

function validatePlaylistInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Paste a public or unlisted YouTube playlist URL to link it.";
  }
  // Allow bare playlist IDs (e.g., PL..., UU..., OLAK...)
  if (/^[A-Za-z0-9_-]{10,64}$/.test(trimmed)) {
    return null;
  }
  try {
    const normalized = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const isYouTubeHost =
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtu.be";
    if (!isYouTubeHost) {
      return "Enter a YouTube playlist URL (for example, youtube.com/playlist?list=PL...).";
    }
    const listParam = parsed.searchParams.get("list")?.trim();
    if (!listParam) {
      return "This YouTube link doesn’t include a playlist ID (?list=...). Open the playlist page and copy its URL.";
    }
    if (listParam.toUpperCase() === "WL") {
      return "YouTube blocks API access to private Watch Later (list=WL). Save videos to an Unlisted or Public playlist, or use Google Takeout CSV below.";
    }
    return null;
  } catch {
    return "Enter a valid YouTube playlist URL (for example, youtube.com/playlist?list=PL...).";
  }
}

function normalizePlaylistInput(raw: string): string {
  const trimmed = raw.trim();
  if (
    !/^[A-Za-z0-9_-]{10,64}$/.test(trimmed) &&
    !/^https?:\/\//i.test(trimmed)
  ) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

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

function isPlaylistsIndexFile(filename: string): boolean {
  return filename.trim().toLowerCase() === "playlists.csv";
}

function derivePlaylistLabel(filename: string): string {
  const trimmed = filename.trim();
  const withoutExt = trimmed.toLowerCase().endsWith(".csv")
    ? trimmed.slice(0, -4)
    : trimmed;
  const withoutVideos = withoutExt.toLowerCase().endsWith("-videos")
    ? withoutExt.slice(0, -7)
    : withoutExt.toLowerCase().endsWith("_videos")
      ? withoutExt.slice(0, -7)
      : withoutExt;
  return withoutVideos.trim() || trimmed;
}

function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path d="m4.75 10.5 3.25 3.25 7.25-7.5" />
    </svg>
  );
}

function UploadTrayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <path d="M12 15V5m0 0-4 4m4-4 4 4" />
      <path d="M4 15.5v2.25A2.25 2.25 0 0 0 6.25 20h11.5A2.25 2.25 0 0 0 20 17.75V15.5" />
    </svg>
  );
}

export function YouTubeImportPanel({
  onOpenLibrary,
  accountId,
  accountSlot = "main",
  accountLabel = "Main",
  isAltReadOnly = false,
}: YouTubeImportPanelProps) {
  const playlistInputId = useId();
  const dropzoneInputId = useId();
  const countFormatter = new Intl.NumberFormat();
  const isAltSelected = accountSlot === "alt";

  // Playlist Auto-Sync state
  const [syncStatus, setSyncStatus] = useState<YouTubeSyncStatus | null>(null);
  const [loadingSyncStatus, setLoadingSyncStatus] = useState(true);
  const [playlistUrlInput, setPlaylistUrlInput] = useState("");
  const [syncBusyAction, setSyncBusyAction] = useState<SyncBusyAction>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [showOpenLibraryInNotice, setShowOpenLibraryInNotice] = useState(false);

  // Google Takeout CSV fallback state
  const [files, setFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<ImportStage>("idle");
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<YouTubeImportBatch | null>(null);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const [isDragActive, setIsDragActive] = useState(false);

  const dragDepthRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadSyncStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getYouTubeSyncStatus(signal, accountId);
        if (!signal?.aborted) {
          setSyncStatus(next);
        }
      } catch (caught) {
        if (!signal?.aborted) {
          setSyncError(
            caught instanceof Error
              ? caught.message
              : "Could not load YouTube playlist sync status.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingSyncStatus(false);
        }
      }
    },
    [accountId],
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingSyncStatus(true);
    setSyncStatus(null);
    setSyncNotice(null);
    setSyncError(null);
    setShowOpenLibraryInNotice(false);
    setFiles([]);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setResult(null);
    setError(null);
    setNotice(null);
    getYouTubeSyncStatus(controller.signal, accountId)
      .then((next) => {
        if (!cancelled) {
          setSyncStatus(next);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setSyncError(
            caught instanceof Error
              ? caught.message
              : "Could not load YouTube playlist sync status.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingSyncStatus(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [accountId]);

  useEffect(() => {
    if (!syncStatus?.syncInProgress) return;
    const timer = window.setInterval(() => {
      void loadSyncStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [syncStatus?.syncInProgress, loadSyncStatus]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleAddPlaylist = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isAltReadOnly) return;
    const validationError = validatePlaylistInput(playlistUrlInput);
    if (validationError) {
      setSyncError(validationError);
      setSyncNotice(null);
      setShowOpenLibraryInNotice(false);
      return;
    }

    setSyncBusyAction({ type: "add" });
    setSyncError(null);
    setSyncNotice(null);
    setShowOpenLibraryInNotice(false);

    try {
      const normalized = normalizePlaylistInput(playlistUrlInput);
      const added = await addYouTubeSyncedPlaylist(normalized, accountId);
      setPlaylistUrlInput("");
      setSyncNotice(
        added.newItems > 0
          ? `Linked “${added.playlist.playlistTitle}” — imported ${countFormatter.format(added.newItems)} new ${added.newItems === 1 ? "video" : "videos"} (${countFormatter.format(added.fetchedItems)} fetched).`
          : `Linked “${added.playlist.playlistTitle}” — checked ${countFormatter.format(added.fetchedItems)} ${added.fetchedItems === 1 ? "video" : "videos"}, already in your library.`,
      );
      setShowOpenLibraryInNotice(true);
      await loadSyncStatus();
    } catch (caught) {
      setSyncError(
        caught instanceof Error
          ? caught.message
          : "Could not link and sync this YouTube playlist.",
      );
      await loadSyncStatus();
    } finally {
      setSyncBusyAction(null);
    }
  };

  const handleSyncPlaylist = async (playlist: YouTubeSyncedPlaylist) => {
    if (isAltReadOnly) return;
    setSyncBusyAction({ type: "sync-one", id: playlist.id });
    setSyncError(null);
    setSyncNotice(null);
    setShowOpenLibraryInNotice(false);

    try {
      const synced = await syncYouTubePlaylist(playlist.id);
      setSyncNotice(
        synced.newItems > 0
          ? `Synced “${synced.playlist.playlistTitle}” — imported ${countFormatter.format(synced.newItems)} new ${synced.newItems === 1 ? "video" : "videos"} (${countFormatter.format(synced.fetchedItems)} checked).`
          : `Checked “${synced.playlist.playlistTitle}” (${countFormatter.format(synced.fetchedItems)} ${synced.fetchedItems === 1 ? "video" : "videos"}) — everything is already up to date.`,
      );
      setShowOpenLibraryInNotice(true);
      await loadSyncStatus();
    } catch (caught) {
      setSyncError(
        caught instanceof Error
          ? caught.message
          : `Could not sync “${playlist.playlistTitle}”.`,
      );
      await loadSyncStatus();
    } finally {
      setSyncBusyAction(null);
    }
  };

  const handleSyncAll = async () => {
    if (isAltReadOnly) return;
    setSyncBusyAction({ type: "sync-all" });
    setSyncError(null);
    setSyncNotice(null);
    setShowOpenLibraryInNotice(false);

    try {
      const synced = await syncAllYouTubePlaylists(accountId);
      setSyncNotice(
        synced.newItems > 0
          ? `Synced ${countFormatter.format(synced.syncedPlaylists)} ${synced.syncedPlaylists === 1 ? "playlist" : "playlists"} — added ${countFormatter.format(synced.newItems)} new ${synced.newItems === 1 ? "video" : "videos"} (${countFormatter.format(synced.fetchedItems)} checked).`
          : `Checked ${countFormatter.format(synced.syncedPlaylists)} ${synced.syncedPlaylists === 1 ? "playlist" : "playlists"} (${countFormatter.format(synced.fetchedItems)} ${synced.fetchedItems === 1 ? "video" : "videos"}) — everything is already up to date.`,
      );
      setShowOpenLibraryInNotice(true);
      await loadSyncStatus();
    } catch (caught) {
      setSyncError(
        caught instanceof Error
          ? caught.message
          : "Could not sync your linked YouTube playlists.",
      );
      await loadSyncStatus();
    } finally {
      setSyncBusyAction(null);
    }
  };

  const handleRemovePlaylist = async (playlist: YouTubeSyncedPlaylist) => {
    setSyncBusyAction({ type: "remove", id: playlist.id });
    setSyncError(null);
    setSyncNotice(null);
    setShowOpenLibraryInNotice(false);

    try {
      await removeYouTubeSyncedPlaylist(playlist.id);
      setSyncNotice(
        `Unlinked “${playlist.playlistTitle}”. Previously imported videos remain in your library.`,
      );
      await loadSyncStatus();
    } catch (caught) {
      setSyncError(
        caught instanceof Error
          ? caught.message
          : `Could not unlink “${playlist.playlistTitle}”.`,
      );
    } finally {
      setSyncBusyAction(null);
    }
  };

  // --- Takeout CSV handlers (secondary fallback) ---
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const videoFileCount = files.filter(
    (file) => !isPlaylistsIndexFile(file.name),
  ).length;
  const hasPlaylistsIndex = files.some((file) =>
    isPlaylistsIndexFile(file.name),
  );
  const canImport = videoFileCount > 0 && stage !== "importing" && !isAltReadOnly;

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      const incomingList = Array.from(incoming);
      if (incomingList.length === 0) return;

      const rejected: string[] = [];
      const existingNames = new Map<string, number>();
      const next = [...files];
      for (let i = 0; i < next.length; i += 1) {
        existingNames.set(next[i].name.toLowerCase(), i);
      }

      let projectedBytes = next.reduce((sum, file) => sum + file.size, 0);
      let addedCount = 0;

      for (const file of incomingList) {
        if (getFileExtension(file.name) !== CSV_EXTENSION) {
          rejected.push(
            `${file.name} isn’t a CSV file. Select .csv files from Takeout/YouTube and YouTube Music/playlists/.`,
          );
          continue;
        }
        if (file.size === 0) {
          rejected.push(`${file.name} is empty.`);
          continue;
        }

        const lowerName = file.name.toLowerCase();
        const existingIndex = existingNames.get(lowerName);
        if (existingIndex !== undefined) {
          const replacementBytes =
            projectedBytes - next[existingIndex].size + file.size;
          if (replacementBytes > YOUTUBE_MAX_IMPORT_BYTES) {
            rejected.push(
              `Combined upload (${formatBytes(replacementBytes)}) exceeds the 50\u00A0MB limit.`,
            );
            continue;
          }
          next[existingIndex] = file;
          projectedBytes = replacementBytes;
          addedCount += 1;
          continue;
        }

        if (next.length >= YOUTUBE_MAX_IMPORT_FILES) {
          rejected.push(
            `You can upload up to ${YOUTUBE_MAX_IMPORT_FILES} CSV files at once.`,
          );
          break;
        }
        if (projectedBytes + file.size > YOUTUBE_MAX_IMPORT_BYTES) {
          rejected.push(
            `Combined upload (${formatBytes(projectedBytes + file.size)}) exceeds the 50\u00A0MB limit.`,
          );
          continue;
        }

        existingNames.set(lowerName, next.length);
        next.push(file);
        projectedBytes += file.size;
        addedCount += 1;
      }

      if (addedCount > 0) {
        // Keep `playlists.csv` at the top, followed by video CSVs sorted alphabetically.
        next.sort((a, b) => {
          const aIndex = isPlaylistsIndexFile(a.name) ? 0 : 1;
          const bIndex = isPlaylistsIndexFile(b.name) ? 0 : 1;
          if (aIndex !== bIndex) return aIndex - bIndex;
          return a.name.localeCompare(b.name);
        });
        setFiles(next);
      }

      setNotice(null);
      setError(rejected[0] ?? null);
    },
    [files],
  );

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      addFiles(event.target.files);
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
      addFiles(event.dataTransfer.files);
    }
  };

  const handleRemoveFile = (targetKey: string) => {
    setFiles((current) => current.filter((file) => fileKey(file) !== targetKey));
    setError(null);
    setNotice(null);
  };

  const handleReset = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setFiles([]);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setResult(null);
    setError(null);
    setNotice(null);
  };

  const handleCancelImport = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
  };

  const handleStartImport = async () => {
    if (!canImport) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    setNotice(null);
    setResult(null);
    setStage("importing");
    setProgress(8);
    setStatusMessage("Uploading YouTube playlist CSVs…");

    try {
      const batch = await importYouTubeExport({
        files,
        accountId,
        signal: controller.signal,
        onProgress: ({ phase, percent }) => {
          setProgress(percent);
          setStatusMessage(
            phase === "uploading"
              ? "Uploading YouTube playlist CSVs…"
              : "Importing playlists and fetching video titles…",
          );
        },
      });
      abortControllerRef.current = null;
      setResult(batch);
      setStatusRefreshKey((count) => count + 1);
      setStage("complete");
      void loadSyncStatus();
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
          : "Could not import your YouTube export.",
      );
    }
  };

  const isAnySyncBusy =
    syncBusyAction !== null || Boolean(syncStatus?.syncInProgress);
  const autoSyncIntervalDays = syncStatus?.autoSyncIntervalDays ?? 7;
  const globalCooldownLabel =
    syncStatus && !syncStatus.canManualSync
      ? formatRemainingCooldown(syncStatus.nextManualSyncAt)
      : null;
  const linkedPlaylists = syncStatus?.playlists ?? [];
  const hasLinkedPlaylists = linkedPlaylists.length > 0;
  const hasSyncErrorState = syncStatus?.status === "error";

  const dropzoneTitle = isDragActive
    ? "Drop your YouTube Takeout CSV files here"
    : files.length > 0
      ? "Drop more playlist CSVs, or browse to add"
      : "Drop your YouTube playlist CSV files, or browse";

  const dropzoneSubtitle =
    files.length > 0
      ? `${countFormatter.format(videoFileCount)} playlist ${videoFileCount === 1 ? "file" : "files"}${hasPlaylistsIndex ? " + playlists.csv" : ""} · ${formatBytes(totalBytes)} of 50\u00A0MB`
      : "Select playlists.csv (optional) and one or more *-videos.csv files (e.g. Watch later-videos.csv)";

  return (
    <div className="yt-sync-stack">
      {/* Primary Hero: YouTube Playlist Auto-Sync */}
      <section className="import-section" aria-labelledby="youtube-sync-heading">
        <div className="import-section-header">
          <h2 id="youtube-sync-heading" className="import-section-title">
            YouTube Playlist Auto-Sync
          </h2>
          <div className="import-format-badges">
            <Badge variant="outline" className="import-ext-badge">
              YouTube Data API
            </Badge>
            <Badge variant="outline" className="import-ext-badge">
              Public / Unlisted
            </Badge>
            {syncStatus && syncStatus.playlistCount > 0 && (
              <Badge
                variant={hasSyncErrorState ? "outline" : "secondary"}
                className={
                  hasSyncErrorState
                    ? "import-warning-badge"
                    : "import-ready-badge"
                }
              >
                {syncStatus.syncInProgress
                  ? "Syncing…"
                  : `${countFormatter.format(syncStatus.playlistCount)} linked`}
              </Badge>
            )}
          </div>
        </div>

        <div className="import-card x-import-card yt-sync-card">
          {loadingSyncStatus ? (
            <div className="x-import-loading" role="status" aria-live="polite">
              <Loader
                variant="dots"
                size={20}
                speed={1}
                label="Checking YouTube playlist sync…"
              />
              <span>Checking YouTube playlist sync status…</span>
            </div>
          ) : (
            <>
              <div className="x-import-overview">
                <h3>
                  {hasLinkedPlaylists
                    ? "Auto-syncing your YouTube playlists"
                    : "Sync public or unlisted YouTube playlists automatically"}
                </h3>
                <p>
                  Paste any <strong>public or unlisted</strong> YouTube playlist
                  URL — no Google OAuth required. Saves Central imports video
                  titles, channel names, descriptions, and thumbnails
                  automatically for instant keyword &amp; AI search, and
                  auto-syncs every {autoSyncIntervalDays} days with on-demand
                  manual refreshes.
                </p>
              </div>

              <p className="yt-sync-tip">
                <strong>Tip:</strong> YouTube blocks API access to private{" "}
                <em>Watch Later</em>. Save videos you want to keep to an{" "}
                <strong>Unlisted</strong> or <strong>Public</strong> playlist
                and paste its link here.
              </p>

              {syncStatus?.configured === false && (
                <p className="import-error" role="alert">
                  YouTube playlist auto-sync is not configured on the server
                  yet. Set <code>YOUTUBE_API_KEY</code> in{" "}
                  <code>backend/.env</code>, or use Google Takeout CSV below.
                </p>
              )}

              <form
                className="yt-playlist-form"
                onSubmit={handleAddPlaylist}
                noValidate
              >
                <label htmlFor={playlistInputId} className="sr-only">
                  YouTube playlist URL
                </label>
                <input
                  id={playlistInputId}
                  name="youtube-playlist-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://www.youtube.com/playlist?list=PL..."
                  value={playlistUrlInput}
                  disabled={
                    isAnySyncBusy ||
                    syncStatus?.configured === false ||
                    isAltReadOnly
                  }
                  onChange={(event) => {
                    setPlaylistUrlInput(event.target.value);
                    if (syncError) setSyncError(null);
                  }}
                  className="yt-playlist-input"
                />
                <Button
                  type="submit"
                  disabled={
                    isAnySyncBusy ||
                    syncStatus?.configured === false ||
                    isAltReadOnly ||
                    playlistUrlInput.trim().length === 0
                  }
                  className="import-primary-button yt-playlist-submit"
                >
                  {syncBusyAction?.type === "add"
                    ? "Linking & syncing…"
                    : isAltSelected
                      ? `Link to ${accountLabel}`
                      : "Link & sync playlist"}
                </Button>
              </form>

              {syncError && (
                <p className="import-error" role="alert" aria-live="polite">
                  {syncError}
                </p>
              )}

              {!syncError && syncStatus?.lastSyncError && (
                <p className="import-error" role="alert" aria-live="polite">
                  Last sync issue: {syncStatus.lastSyncError}
                </p>
              )}

              {!syncError && syncNotice && (
                <div
                  className="import-notice yt-sync-notice"
                  role="status"
                  aria-live="polite"
                >
                  <span>{syncNotice}</span>
                  {showOpenLibraryInNotice && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => onOpenLibrary("youtube")}
                      className="import-secondary-button"
                    >
                      Open YouTube library
                    </Button>
                  )}
                </div>
              )}

              {hasLinkedPlaylists && syncStatus && (
                <>
                  <div
                    className="import-summary-grid"
                    aria-label="YouTube sync summary"
                  >
                    <div className="import-summary-stat">
                      <span className="import-summary-label">
                        Linked playlists
                      </span>
                      <span className="import-summary-value">
                        {countFormatter.format(syncStatus.playlistCount)}
                      </span>
                    </div>
                    <div className="import-summary-stat">
                      <span className="import-summary-label">Saved videos</span>
                      <span className="import-summary-value">
                        {countFormatter.format(syncStatus.totalSavedItems)}
                      </span>
                    </div>
                    <div className="import-summary-stat">
                      <span className="import-summary-label">Last synced</span>
                      <span className="import-summary-value x-summary-date">
                        {formatDateTime(syncStatus.lastSyncedAt) ?? "Pending"}
                      </span>
                    </div>
                    <div className="import-summary-stat">
                      <span className="import-summary-label">
                        Next auto-sync
                      </span>
                      <span className="import-summary-value x-summary-date">
                        {formatDateTime(syncStatus.nextScheduledSyncAt) ?? "—"}
                      </span>
                    </div>
                  </div>

                  <ul
                    className="yt-playlist-list"
                    aria-label="Linked YouTube playlists"
                  >
                    {linkedPlaylists.map((playlist) => {
                      const privacyLabel = formatPrivacyLabel(
                        playlist.privacyStatus,
                      );
                      const lastSyncedLabel = formatDateTime(
                        playlist.lastSyncedAt,
                      );
                      const rowCooldown = !playlist.canManualSync
                        ? formatRemainingCooldown(playlist.nextManualSyncAt)
                        : null;
                      const isSyncingThis =
                        (syncBusyAction?.type === "sync-one" &&
                          syncBusyAction.id === playlist.id) ||
                        playlist.syncInProgress;
                      const isRemovingThis =
                        syncBusyAction?.type === "remove" &&
                        syncBusyAction.id === playlist.id;
                      const metaParts = [
                        playlist.channelTitle,
                        `${countFormatter.format(playlist.itemCount)} ${playlist.itemCount === 1 ? "video" : "videos"}`,
                        lastSyncedLabel
                          ? `Synced ${lastSyncedLabel}`
                          : "Pending sync",
                      ].filter(Boolean);

                      return (
                        <li key={playlist.id} className="yt-playlist-row">
                          <div className="yt-playlist-meta">
                            <div className="yt-playlist-title-row">
                              <a
                                href={playlist.playlistUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="yt-playlist-title"
                              >
                                {playlist.playlistTitle}
                              </a>
                              {privacyLabel && (
                                <Badge
                                  variant="outline"
                                  className="import-ext-badge"
                                >
                                  {privacyLabel}
                                </Badge>
                              )}
                              {playlist.status === "error" && (
                                <Badge
                                  variant="outline"
                                  className="import-warning-badge"
                                >
                                  Sync issue
                                </Badge>
                              )}
                            </div>
                            <span className="yt-playlist-submeta">
                              {metaParts.join(" · ")}
                            </span>
                            {playlist.lastSyncError && (
                              <p
                                className="yt-playlist-row-error"
                                role="alert"
                              >
                                {playlist.lastSyncError}
                              </p>
                            )}
                          </div>

                          <div className="yt-playlist-actions">
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={
                                !playlist.canManualSync ||
                                isAnySyncBusy ||
                                isAltReadOnly
                              }
                              onClick={() => handleSyncPlaylist(playlist)}
                              className="import-secondary-button"
                              title={
                                rowCooldown
                                  ? `Manual sync available in ${rowCooldown}`
                                  : `Sync “${playlist.playlistTitle}” now`
                              }
                            >
                              {isSyncingThis
                                ? "Syncing…"
                                : rowCooldown
                                  ? `Sync in ${rowCooldown}`
                                  : "Sync"}
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={isAnySyncBusy}
                              onClick={() => handleRemovePlaylist(playlist)}
                              className="import-clear-button"
                              title="Unlink playlist (previously imported videos stay in your library)"
                            >
                              {isRemovingThis ? "Unlinking…" : "Unlink"}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="import-actions">
                    <Button
                      type="button"
                      disabled={
                        !syncStatus.canManualSync ||
                        isAnySyncBusy ||
                        isAltReadOnly
                      }
                      onClick={handleSyncAll}
                      className="import-primary-button"
                      title={
                        globalCooldownLabel
                          ? `Manual sync is limited to ${
                              syncStatus.manualSyncCooldownHours === 1
                                ? "once per hour"
                                : `once every ${syncStatus.manualSyncCooldownHours} hours`
                            } (available in ${globalCooldownLabel}).`
                          : "Check all linked playlists for new videos"
                      }
                    >
                      {syncBusyAction?.type === "sync-all" ||
                      syncStatus.syncInProgress
                        ? "Syncing playlists…"
                        : globalCooldownLabel
                          ? `Sync all in ${globalCooldownLabel}`
                          : "Sync all"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onOpenLibrary("youtube")}
                      className="import-secondary-button"
                    >
                      Open YouTube library
                    </Button>
                  </div>

                  <p className="yt-unlink-hint">
                    Unlinking stops future auto-syncs for a playlist; previously
                    imported videos remain in your library.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </section>

      {/* Secondary Collapsible Section: Google Takeout CSV Fallback */}
      <details className="import-fallback-details">
        <summary className="import-fallback-summary">
          <span className="import-fallback-summary-left">
            <span>Or import private Watch Later via Google Takeout CSV</span>
            <Badge variant="outline" className="import-ext-badge">
              .csv fallback
            </Badge>
          </span>
        </summary>

        <div className="import-fallback-body">
          {stage === "complete" && result ? (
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
                  <h2>YouTube playlists imported</h2>
                  <p>
                    Imported {countFormatter.format(result.importedItems)} saved{" "}
                    {result.importedItems === 1 ? "video" : "videos"} across{" "}
                    {countFormatter.format(result.importedCollections)}{" "}
                    {result.importedCollections === 1
                      ? "playlist"
                      : "playlists"}
                    . Video titles and channel names were enriched automatically
                    where available.
                  </p>
                </div>
              </div>

              <div className="import-summary-grid" aria-label="Import summary">
                <div className="import-summary-stat">
                  <span className="import-summary-label">Saved videos</span>
                  <span className="import-summary-value">
                    {countFormatter.format(result.importedItems)}
                  </span>
                </div>
                <div className="import-summary-stat">
                  <span className="import-summary-label">Playlists</span>
                  <span className="import-summary-value">
                    {countFormatter.format(result.importedCollections)}
                  </span>
                </div>
                {result.discrepancies.length > 0 && (
                  <div className="import-summary-stat">
                    <span className="import-summary-label">Notes</span>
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
                    {result.discrepancies.length === 1 ? "item" : "items"} noted
                    during import
                  </summary>
                  <div className="import-guide-body">
                    <ul className="import-discrepancy-list">
                      {result.discrepancies.slice(0, 20).map((entry, index) => (
                        <li key={`${entry.collection}:${entry.url}:${index}`}>
                          <strong>{entry.collection.trim() || "Playlist"}</strong>
                          {" — "}
                          <span>{entry.reason}</span>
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
                  onClick={() => onOpenLibrary("youtube")}
                  className="import-primary-button"
                >
                  Open YouTube library
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleReset}
                  className="import-secondary-button"
                >
                  Import more playlists
                </Button>
              </div>
            </section>
          ) : (
            <section
              className="import-section"
              aria-labelledby="youtube-files-heading"
            >
              <ManualImportFreshness
                platform="youtube"
                accountId={accountId}
                variant="card"
                refreshKey={statusRefreshKey}
              />

              <div className="import-section-header">
                <h3 id="youtube-files-heading" className="import-section-title">
                  Google Takeout playlist files
                </h3>
                <div className="import-format-badges">
                  <span className="import-section-hint">
                    {countFormatter.format(files.length)}{" "}
                    {files.length === 1 ? "file" : "files"} attached
                  </span>
                  <Badge variant="outline" className="import-ext-badge">
                    .csv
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
                  className={`import-dropzone${isDragActive ? " is-drag-active" : ""}${videoFileCount > 0 ? " is-complete" : ""}${stage === "importing" || isAltReadOnly ? " is-disabled" : ""}`}
                >
                  <input
                    id={dropzoneInputId}
                    name="youtube-export-files"
                    type="file"
                    accept={CSV_ACCEPT}
                    multiple
                    disabled={stage === "importing" || isAltReadOnly}
                    onChange={handleInputChange}
                    className="sr-only"
                  />
                  <span className="import-dropzone-icon" aria-hidden="true">
                    {videoFileCount > 0 ? <CheckIcon /> : <UploadTrayIcon />}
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

                {!error && hasPlaylistsIndex && videoFileCount === 0 && (
                  <p
                    className="import-notice"
                    role="status"
                    aria-live="polite"
                  >
                    playlists.csv attached — now add at least one playlist video
                    CSV (such as Watch later-videos.csv) to import its videos.
                  </p>
                )}

                {!error && notice && (
                  <p
                    className="import-notice"
                    role="status"
                    aria-live="polite"
                  >
                    {notice}
                  </p>
                )}

                {files.length > 0 && (
                  <ul
                    className="import-file-list"
                    aria-label="Selected YouTube playlist CSV files"
                  >
                    {files.map((file) => {
                      const isIndex = isPlaylistsIndexFile(file.name);
                      const key = fileKey(file);
                      return (
                        <li key={key} className="import-file-row is-attached">
                          <div className="import-file-meta">
                            <div className="import-file-title-row">
                              <span className="import-file-slot-title">
                                {isIndex
                                  ? "Playlist metadata index"
                                  : derivePlaylistLabel(file.name)}
                              </span>
                              <Badge
                                variant="outline"
                                className={
                                  isIndex
                                    ? "import-ext-badge"
                                    : "import-ready-badge"
                                }
                              >
                                {isIndex ? "Metadata" : "Playlist"}
                              </Badge>
                            </div>
                            <span className="import-file-name">
                              {file.name} · {formatBytes(file.size)}
                            </span>
                          </div>

                          <div className="import-file-controls">
                            <button
                              type="button"
                              disabled={stage === "importing"}
                              onClick={() => handleRemoveFile(key)}
                              className="import-file-remove"
                            >
                              Remove
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {stage === "importing" && (
                  <div
                    className="import-progress-box"
                    role="status"
                    aria-live="polite"
                  >
                    <Progress value={progress} className="import-progress">
                      <div className="import-progress-head">
                        <ProgressLabel className="import-progress-label">
                          <Loader
                            variant="dots"
                            size={16}
                            speed={1}
                            label="Importing YouTube playlists"
                          />
                          <span>{statusMessage}</span>
                        </ProgressLabel>
                        <ProgressValue className="import-progress-value" />
                      </div>
                    </Progress>
                  </div>
                )}

                <div className="import-actions">
                  <Button
                    type="button"
                    disabled={!canImport}
                    onClick={handleStartImport}
                    className="import-primary-button"
                  >
                    {stage === "importing"
                      ? "Importing playlists…"
                      : videoFileCount > 0
                        ? `Import ${countFormatter.format(videoFileCount)} ${videoFileCount === 1 ? "playlist" : "playlists"}`
                        : "Import YouTube playlists"}
                  </Button>
                  {stage === "importing" ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleCancelImport}
                      className="import-secondary-button"
                    >
                      Cancel
                    </Button>
                  ) : files.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleReset}
                      className="import-secondary-button"
                    >
                      Clear files
                    </Button>
                  ) : null}
                </div>
              </div>

              <details className="import-guide">
                <summary className="import-guide-summary">
                  How to export your YouTube playlists from Google Takeout
                </summary>
                <div className="import-guide-video-wrap">
                  <GuideVideoPlayer
                    video={PLATFORM_GUIDE_VIDEOS.youtube}
                    variant="compact"
                    showCaption={false}
                  />
                </div>
                <div className="import-guide-body">
                  <ol className="import-guide-steps">
                    {YOUTUBE_EXPORT_STEPS.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <p className="import-discrepancy-note">
                    Need step-by-step details? Read the{" "}
                    <Link
                      href="/guides/export-youtube-playlists"
                      className="library-heading-note-link"
                    >
                      YouTube Takeout export guide
                    </Link>
                    .
                  </p>
                </div>
              </details>
            </section>
          )}
        </div>
      </details>
    </div>
  );
}
