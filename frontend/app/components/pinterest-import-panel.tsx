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
  PINTEREST_MAX_IMPORT_BYTES,
  PINTEREST_MAX_IMPORT_FILES,
  importPinterestExport,
  type PinterestImportBatch,
} from "../lib/platforms/pinterest-api";
import { PLATFORM_GUIDE_VIDEOS } from "../lib/guide-videos";
import type { AccountSlot } from "../lib/saved-library-types";
import type { PlatformId } from "../platforms/platform-registry";
import { GuideVideoPlayer } from "./guide-video-player";
import { ManualImportFreshness } from "./manual-import-freshness";

const HTML_EXTENSIONS = new Set([".html", ".htm"]);
const HTML_ACCEPT = ".html,.htm,text/html";

const PINTEREST_EXPORT_STEPS: readonly string[] = [
  "Open Pinterest Settings → Privacy and data → Request your data. Pinterest exports your full account archive (there is no option to deselect individual categories).",
  "Download the ZIP archive from Pinterest’s email link and unzip it to reveal the pinterest/ folder.",
  "Open pinterest/pins/ and select the numbered HTML file(s) inside (such as 0001.html, plus 0002.html, etc. if your export spans multiple pages).",
];

type ImportStage = "idle" | "importing" | "complete";

interface PinterestImportPanelProps {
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

export function PinterestImportPanel({
  onOpenLibrary,
  accountId,
  accountSlot = "main",
  accountLabel = "Main",
  isAltReadOnly = false,
}: PinterestImportPanelProps) {
  const dropzoneInputId = useId();
  const isAltSelected = accountSlot === "alt";

  const [files, setFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<ImportStage>("idle");
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<PinterestImportBatch | null>(null);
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
        if (!HTML_EXTENSIONS.has(getFileExtension(file.name))) {
          rejected.push(
            `${file.name} isn’t an HTML file. Select the numbered .html files inside your unzipped pinterest/pins/ folder (such as 0001.html).`,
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
          if (replacementBytes > PINTEREST_MAX_IMPORT_BYTES) {
            rejected.push(
              `Adding ${file.name} would exceed the ${formatBytes(PINTEREST_MAX_IMPORT_BYTES)} combined limit.`,
            );
            continue;
          }
          next[existingIndex] = file;
          projectedBytes = replacementBytes;
          addedCount += 1;
          continue;
        }

        if (next.length >= PINTEREST_MAX_IMPORT_FILES) {
          rejected.push(
            `You can upload up to ${PINTEREST_MAX_IMPORT_FILES} HTML files per import.`,
          );
          break;
        }

        if (projectedBytes + file.size > PINTEREST_MAX_IMPORT_BYTES) {
          rejected.push(
            `Adding ${file.name} would exceed the ${formatBytes(PINTEREST_MAX_IMPORT_BYTES)} combined limit.`,
          );
          continue;
        }

        existingNames.set(lowerName, next.length);
        next.push(file);
        projectedBytes += file.size;
        addedCount += 1;
      }

      if (addedCount > 0) {
        next.sort((a, b) => a.name.localeCompare(b.name));
        setFiles(next);
        setResult(null);
        setStage("idle");
        setProgress(0);
        setStatusMessage("");
        setNotice(
          addedCount === 1
            ? "Added 1 Pinterest pins HTML file."
            : `Added ${addedCount} Pinterest pins HTML files.`,
        );
      }

      setError(rejected.length > 0 ? rejected.join(" ") : null);
    },
    [files],
  );

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      addFiles(event.target.files);
    }
    event.target.value = "";
  };

  const handleRemoveFile = (target: File) => {
    if (stage === "importing") return;
    setFiles((current) =>
      current.filter((entry) => fileKey(entry) !== fileKey(target)),
    );
    setError(null);
    setNotice(null);
  };

  const handleClear = () => {
    if (stage === "importing") return;
    setFiles([]);
    setResult(null);
    setStage("idle");
    setProgress(0);
    setStatusMessage("");
    setError(null);
    setNotice(null);
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (stage === "importing") return;
    dragDepthRef.current += 1;
    setIsDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (stage === "importing") return;
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);
    if (stage === "importing") return;
    if (event.dataTransfer.files) {
      addFiles(event.dataTransfer.files);
    }
  };

  const handleStartImport = async () => {
    if (!canImport) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStage("importing");
    setProgress(8);
    setStatusMessage("Uploading Pinterest pins HTML…");
    setError(null);
    setNotice(null);
    setResult(null);

    try {
      const batch = await importPinterestExport({
        files,
        accountId,
        signal: controller.signal,
        onProgress: (update) => {
          setProgress(update.percent);
          setStatusMessage(
            update.phase === "uploading"
              ? "Uploading Pinterest pins HTML…"
              : "Parsing pins, boards, and image links…",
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
          : "Could not import your Pinterest pins.",
      );
    } finally {
      abortControllerRef.current = null;
    }
  };

  return (
    <section
      className="import-section"
      aria-labelledby="pinterest-import-heading"
    >
      <div className="import-section-header">
        <div>
          <h2 id="pinterest-import-heading" className="import-section-title">
            Pinterest pins HTML export
          </h2>
          <span className="import-section-hint">
            Upload 0001.html (and any other numbered files) from your unzipped{" "}
            <code>pinterest/pins/</code> folder.
          </span>
        </div>
        <div className="import-format-badges">
          <Badge variant="outline" className="import-ext-badge">
            .html
          </Badge>
          {files.length > 0 && (
            <Badge className="import-ready-badge">
              {files.length} {files.length === 1 ? "file" : "files"} ready
            </Badge>
          )}
        </div>
      </div>

      <ManualImportFreshness
        platform="pinterest"
        accountId={accountId}
        variant="card"
        refreshKey={statusRefreshKey}
      />

      {stage === "complete" && result ? (
        <div className="import-complete-card" role="status" aria-live="polite">
          <div className="import-complete-head">
            <span className="import-complete-mark" aria-hidden="true">
              <CheckIcon />
            </span>
            <div className="import-complete-copy">
              <h2>Pinterest import complete</h2>
              <p>
                Imported {countFormatter.format(result.importedItems)}{" "}
                {result.importedItems === 1 ? "pin" : "pins"} across{" "}
                {countFormatter.format(result.importedCollections)}{" "}
                {result.importedCollections === 1 ? "board" : "boards"}. IP
                addresses from the export were stripped automatically, and your
                manual collections stayed intact.
              </p>
            </div>
          </div>

          <div className="import-summary-grid">
            <div className="import-summary-stat">
              <span className="import-summary-label">Pins saved</span>
              <span className="import-summary-value">
                {countFormatter.format(result.importedItems)}
              </span>
            </div>
            <div className="import-summary-stat">
              <span className="import-summary-label">Boards</span>
              <span className="import-summary-value">
                {countFormatter.format(result.importedCollections)}
              </span>
            </div>
          </div>

          {result.discrepancies.length > 0 && (
            <details className="import-guide">
              <summary className="import-guide-summary">
                {result.discrepancies.length}{" "}
                {result.discrepancies.length === 1 ? "note" : "notes"} from this
                import
              </summary>
              <div className="import-guide-body">
                <ul className="import-discrepancy-list">
                  {result.discrepancies.map((item, idx) => (
                    <li key={`${item.file}-${idx}`}>
                      <strong>{item.file}</strong>: {item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )}

          <div className="import-actions">
            <Button
              type="button"
              onClick={() => onOpenLibrary("pinterest")}
              className="import-primary-button"
            >
              Open Pinterest library
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleClear}
              className="import-secondary-button"
            >
              Import more files
            </Button>
          </div>
        </div>
      ) : (
        <div className="import-card">
          <label
            htmlFor={dropzoneInputId}
            className={`import-dropzone${isDragActive ? " is-drag-active" : ""}${
              stage === "importing" || isAltReadOnly ? " is-disabled" : ""
            }${files.length > 0 ? " is-complete" : ""}`}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <input
              id={dropzoneInputId}
              type="file"
              accept={HTML_ACCEPT}
              multiple
              disabled={stage === "importing" || isAltReadOnly}
              onChange={handleFileInput}
              className="sr-only"
            />
            <span className="import-dropzone-icon" aria-hidden="true">
              <UploadTrayIcon />
            </span>
            <span className="import-dropzone-title">
              {files.length > 0
                ? "Drop more pins HTML files or click to add"
                : "Drop your Pinterest pins HTML file(s) here"}
            </span>
            <span className="import-dropzone-subtitle">
              Unzip the downloaded <code>pinterest</code> archive, open{" "}
              <code>pins/</code>, and select <code>0001.html</code> (plus any
              additional numbered pages).
            </span>
          </label>

          {error && (
            <p className="import-error" role="alert">
              {error}
            </p>
          )}

          {notice && !error && (
            <p className="import-notice" role="status">
              {notice}
            </p>
          )}

          {files.length > 0 && (
            <ul className="import-file-list" aria-label="Selected Pinterest files">
              {files.map((file) => (
                <li key={fileKey(file)} className="import-file-row">
                  <div className="import-file-meta">
                    <span className="import-file-name" title={file.name}>
                      {file.name}
                    </span>
                    <span className="import-file-size">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                  <div className="import-file-row-actions">
                    <Badge variant="outline" className="import-ext-badge">
                      Pins HTML
                    </Badge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={stage === "importing"}
                      onClick={() => handleRemoveFile(file)}
                      aria-label={`Remove ${file.name}`}
                      className="import-remove-button"
                    >
                      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
                        <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
                      </svg>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {stage === "importing" && (
            <div className="import-progress-block" role="status" aria-live="polite">
              <Progress value={progress} className="import-progress">
                <ProgressLabel className="import-progress-label">
                  <Loader
                    variant="dots"
                    size={16}
                    className="import-inline-loader"
                  />
                  <span>{statusMessage || "Importing…"}</span>
                </ProgressLabel>
                <ProgressValue className="import-progress-value">
                  {() => `${progress}%`}
                </ProgressValue>
              </Progress>
            </div>
          )}

          <div className="import-actions">
            <Button
              type="button"
              disabled={!canImport}
              onClick={() => void handleStartImport()}
              className="import-primary-button"
            >
              {stage === "importing"
                ? "Importing pins…"
                : isAltSelected
                  ? `Import to Pinterest (${accountLabel})`
                  : `Import ${files.length > 0 ? `${files.length} ${files.length === 1 ? "file" : "files"}` : "Pinterest pins"}`}
            </Button>
            {stage === "importing" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => abortControllerRef.current?.abort()}
                className="import-secondary-button"
              >
                Cancel
              </Button>
            ) : (
              files.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleClear}
                  className="import-clear-button"
                >
                  Clear ({formatBytes(totalBytes)})
                </Button>
              )
            )}
          </div>
        </div>
      )}

      <details className="import-guide" open>
        <summary className="import-guide-summary">
          How to export your pins from Pinterest
        </summary>
        <div className="import-guide-video-wrap">
          <GuideVideoPlayer
            video={PLATFORM_GUIDE_VIDEOS.pinterest}
            variant="compact"
            showCaption={false}
          />
        </div>
        <ol className="import-guide-steps">
          {PINTEREST_EXPORT_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="import-guide-body">
          All pins are imported (including secret boards and pins that are no
          longer live, marked with subtle badges), while export IP addresses are
          stripped automatically.{" "}
          <Link
            href="/guides/export-pinterest-pins"
            className="settings-inline-link"
          >
            Read the full Pinterest export guide →
          </Link>
        </p>
      </details>
    </section>
  );
}
