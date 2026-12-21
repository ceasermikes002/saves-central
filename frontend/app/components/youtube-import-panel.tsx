"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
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
  importYouTubeExport,
  type YouTubeImportBatch,
} from "../lib/platforms/youtube-api";
import { PLATFORM_GUIDE_VIDEOS } from "../lib/guide-videos";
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

interface YouTubeImportPanelProps {
  onOpenLibrary: (platform: PlatformId) => void;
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

export function YouTubeImportPanel({ onOpenLibrary }: YouTubeImportPanelProps) {
  const dropzoneInputId = useId();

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
  const countFormatter = new Intl.NumberFormat();

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const videoFileCount = files.filter(
    (file) => !isPlaylistsIndexFile(file.name),
  ).length;
  const hasPlaylistsIndex = files.some((file) =>
    isPlaylistsIndexFile(file.name),
  );
  const canImport = videoFileCount > 0 && stage !== "importing";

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

  if (stage === "complete" && result) {
    return (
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
              {result.importedCollections === 1 ? "playlist" : "playlists"}.
              Video titles and channel names were enriched automatically where
              available.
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
                    {countFormatter.format(result.discrepancies.length - 20)}{" "}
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
    );
  }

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
    <section className="import-section" aria-labelledby="youtube-files-heading">
      <ManualImportFreshness
        platform="youtube"
        variant="card"
        refreshKey={statusRefreshKey}
      />

      <div className="import-section-header">
        <h2 id="youtube-files-heading" className="import-section-title">
          Google Takeout playlist files
        </h2>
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
          className={`import-dropzone${isDragActive ? " is-drag-active" : ""}${videoFileCount > 0 ? " is-complete" : ""}${stage === "importing" ? " is-disabled" : ""}`}
        >
          <input
            id={dropzoneInputId}
            name="youtube-export-files"
            type="file"
            accept={CSV_ACCEPT}
            multiple
            disabled={stage === "importing"}
            onChange={handleInputChange}
            className="sr-only"
          />
          <span className="import-dropzone-icon" aria-hidden="true">
            {videoFileCount > 0 ? <CheckIcon /> : <UploadTrayIcon />}
          </span>
          <span className="import-dropzone-title">{dropzoneTitle}</span>
          <span className="import-dropzone-subtitle">{dropzoneSubtitle}</span>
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
          <p className="import-notice" role="status" aria-live="polite">
            playlists.csv attached — now add at least one playlist video CSV
            (such as Watch later-videos.csv) to import its videos.
          </p>
        )}

        {!error && notice && (
          <p className="import-notice" role="status" aria-live="polite">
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
                          isIndex ? "import-ext-badge" : "import-ready-badge"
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
          <div className="import-progress-box" role="status" aria-live="polite">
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

      <details className="import-guide" open>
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
  );
}
