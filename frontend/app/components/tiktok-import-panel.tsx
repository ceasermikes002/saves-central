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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  TIKTOK_MAX_IMPORT_BYTES,
  TIKTOK_MAX_IMPORT_FILES,
  importTikTokExport,
  type TikTokImportBatch,
} from "../lib/platforms/tiktok-api";
import { PLATFORM_GUIDE_VIDEOS } from "../lib/guide-videos";
import type { AccountSlot } from "../lib/saved-library-types";
import type { PlatformId } from "../platforms/platform-registry";
import { GuideVideoPlayer } from "./guide-video-player";
import { ManualImportFreshness } from "./manual-import-freshness";

const JSON_EXTENSION = ".json";
const JSON_ACCEPT = ".json,application/json";

const TIKTOK_EXPORT_STEPS: readonly string[] = [
  "In TikTok, open Settings and privacy → Account → Download your data.",
  "Choose Select data to download → Likes and Favorites (or All data), select JSON file format (not TXT), and request your archive.",
  "Once TikTok finishes preparing your export, download and unzip it, then upload user_data_tiktok.json here. Only Favorite Videos and your Favorite Collection names are imported (likes, sounds, and hashtags are skipped).",
  "Private collections note: If a TikTok collection is private, your videos still import and your collection names are preserved, but TikTok omits which videos belong inside private collections—so those videos land in Other ready to move into your collections here (unlike public collections).",
];

type ImportStage = "idle" | "importing" | "complete";

interface TikTokImportPanelProps {
  onOpenLibrary: (platform: PlatformId) => void;
  accountId?: string | null;
  accountSlot?: AccountSlot;
  accountLabel?: string;
  isAltReadOnly?: boolean;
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

export function TikTokImportPanel({
  onOpenLibrary,
  accountId,
  accountSlot = "main",
  accountLabel = "Main",
  isAltReadOnly = false,
}: TikTokImportPanelProps) {
  const dropzoneInputId = useId();
  const isAltSelected = accountSlot === "alt";

  const [files, setFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<ImportStage>("idle");
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<TikTokImportBatch | null>(null);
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

  const prevAccountIdRef = useRef<string | null | undefined>(accountId);
  useEffect(() => {
    if (prevAccountIdRef.current === accountId) return;
    prevAccountIdRef.current = accountId;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setFiles([]);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setResult(null);
    setError(null);
    setNotice(null);
  }, [accountId]);

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const canImport = files.length > 0 && stage !== "importing" && !isAltReadOnly;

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
        if (getFileExtension(file.name) !== JSON_EXTENSION) {
          rejected.push(
            `${file.name} isn’t a JSON file. Request your TikTok data in JSON format (not TXT) and select user_data_tiktok.json.`,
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
          if (replacementBytes > TIKTOK_MAX_IMPORT_BYTES) {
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

        if (next.length >= TIKTOK_MAX_IMPORT_FILES) {
          rejected.push(
            `You can upload up to ${TIKTOK_MAX_IMPORT_FILES} JSON files at once.`,
          );
          break;
        }
        if (projectedBytes + file.size > TIKTOK_MAX_IMPORT_BYTES) {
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
        setFiles(next);
        setResult(null);
        setStage("idle");
        setProgress(0);
        setStatusMessage("");
        setNotice(
          addedCount === 1
            ? "Attached TikTok JSON export."
            : `Attached ${addedCount} TikTok JSON files.`,
        );
      }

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
    setNotice("Import cancelled.");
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
    setStatusMessage("Uploading TikTok JSON export…");

    try {
      const batch = await importTikTokExport({
        files,
        accountId,
        signal: controller.signal,
        onProgress: ({ phase, percent }) => {
          setProgress(percent);
          setStatusMessage(
            phase === "uploading"
              ? "Uploading TikTok JSON export…"
              : "Importing favorites, collections, and fetching video details…",
          );
        },
      });
      setResult(batch);
      setStage("complete");
      setProgress(100);
      setStatusMessage("Import complete");
      setStatusRefreshKey((current) => current + 1);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        setStage("idle");
        setProgress(0);
        setStatusMessage("");
        setNotice("Import cancelled.");
        return;
      }
      setStage("idle");
      setProgress(0);
      setStatusMessage("");
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not import your TikTok export.",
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
            <h2>TikTok favorites imported</h2>
            <p>
              Imported {countFormatter.format(result.importedItems)} favorite{" "}
              {result.importedItems === 1 ? "video" : "videos"}
              {result.importedCollections > 0
                ? ` and ${countFormatter.format(result.importedCollections)} empty ${result.importedCollections === 1 ? "collection" : "collections"}`
                : ""}
              . Note: for private TikTok collections, your videos still import
              and your collection names are preserved, but their contents land
              in Other (unlike public collections) ready to move into your
              collections.
            </p>
          </div>
        </div>

        <div className="import-summary-grid" aria-label="Import summary">
          <div className="import-summary-stat">
            <span className="import-summary-label">Favorite videos</span>
            <span className="import-summary-value">
              {countFormatter.format(result.importedItems)}
            </span>
          </div>
          <div className="import-summary-stat">
            <span className="import-summary-label">Collections ready</span>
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

        <div className="import-actions">
          <Button
            type="button"
            onClick={() => onOpenLibrary("tiktok")}
            className="import-primary-button"
          >
            Open TikTok library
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
    );
  }

  const dropzoneTitle = isDragActive
    ? "Drop user_data_tiktok.json here"
    : files.length > 0
      ? "Replace or add a TikTok JSON export"
      : "Drop user_data_tiktok.json, or browse";

  const dropzoneSubtitle =
    files.length > 0
      ? `${countFormatter.format(files.length)} ${files.length === 1 ? "file" : "files"} · ${formatBytes(totalBytes)} of 50\u00A0MB`
      : "Imports Favorite Videos and Favorite Collection names (likes, sounds, and hashtags are skipped)";

  return (
    <section className="import-section" aria-labelledby="tiktok-files-heading">
      <ManualImportFreshness
        platform="tiktok"
        accountId={accountId}
        variant="card"
        refreshKey={statusRefreshKey}
      />

      <div className="import-section-header">
        <h2 id="tiktok-files-heading" className="import-section-title">
          TikTok JSON export file
        </h2>
        <div className="import-format-badges">
          <span className="import-section-hint">
            {countFormatter.format(files.length)}{" "}
            {files.length === 1 ? "file" : "files"} attached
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
          className={`import-dropzone${isDragActive ? " is-drag-active" : ""}${files.length > 0 ? " is-complete" : ""}${stage === "importing" || isAltReadOnly ? " is-disabled" : ""}`}
        >
          <input
            id={dropzoneInputId}
            name="tiktok-export-files"
            type="file"
            accept={JSON_ACCEPT}
            disabled={stage === "importing" || isAltReadOnly}
            onChange={handleInputChange}
            className="sr-only"
          />
          <span className="import-dropzone-icon" aria-hidden="true">
            {files.length > 0 ? <CheckIcon /> : <UploadTrayIcon />}
          </span>
          <span className="import-dropzone-title">{dropzoneTitle}</span>
          <span className="import-dropzone-subtitle">{dropzoneSubtitle}</span>
        </label>

        <p className="import-notice">
          <strong>Private TikTok collections:</strong> Your saved videos still
          import and your collection names are preserved, but videos from
          private collections are placed in <strong>Other</strong> rather than
          inside the collection (unlike public collections). You can move them
          into your collections anytime under Settings → TikTok.
        </p>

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

        {!error && notice && (
          <p className="import-notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}

        {files.length > 0 && (
          <ul
            className="import-file-list"
            aria-label="Selected TikTok JSON export files"
          >
            {files.map((file) => {
              const key = fileKey(file);
              return (
                <li key={key} className="import-file-row is-attached">
                  <div className="import-file-meta">
                    <div className="import-file-title-row">
                      <span className="import-file-slot-title">
                        TikTok favorites archive
                      </span>
                      <Badge variant="outline" className="import-ready-badge">
                        JSON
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
                    label="Importing TikTok favorites"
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
              ? "Importing favorites…"
              : isAltSelected
                ? `Import to TikTok (${accountLabel})`
                : "Import TikTok favorites"}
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
              Clear file
            </Button>
          ) : null}
        </div>
      </div>

      <details className="import-guide" open>
        <summary className="import-guide-summary">
          How to export your TikTok favorites in JSON format
        </summary>
        <div className="import-guide-video-wrap">
          <GuideVideoPlayer
            video={PLATFORM_GUIDE_VIDEOS.tiktok}
            variant="compact"
            showCaption={false}
          />
        </div>
        <div className="import-guide-body">
          <ol className="import-guide-steps">
            {TIKTOK_EXPORT_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      </details>
    </section>
  );
}
