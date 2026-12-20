"use client";

import { useEffect, useRef, useState } from "react";

export function buildNativeDownloadUrl({
  url,
  fallbackUrl,
  filename,
}: {
  url: string;
  fallbackUrl?: string | null;
  filename: string;
}): string {
  const params = new URLSearchParams({
    url,
    filename,
  });
  if (fallbackUrl && fallbackUrl !== url) {
    params.set("fallback", fallbackUrl);
  }
  return `/api/v1/media/download?${params.toString()}`;
}

export function DownloadIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M8 2.5v7.5" />
      <path d="m5.25 7.25 2.75 2.75 2.75-2.75" />
      <path d="M2.75 11.5v1.25A1.25 1.25 0 0 0 4 14h8a1.25 1.25 0 0 0 1.25-1.25V11.5" />
    </svg>
  );
}

interface NativeDownloadLinkProps {
  url: string;
  fallbackUrl?: string | null;
  filename: string;
  label?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Triggers a direct file download for CDN-hosted images (`i.pinimg.com`, `pbs.twimg.com`)
 * through the authenticated same-origin download proxy.
 */
export function NativeDownloadLink({
  url,
  fallbackUrl,
  filename,
  label = "Download",
  compact = false,
  className,
}: NativeDownloadLinkProps) {
  const href = buildNativeDownloadUrl({ url, fallbackUrl, filename });
  return (
    <a
      href={href}
      download={filename}
      className={
        className ??
        (compact
          ? "media-download-icon-btn"
          : "original-post-link download-action-btn")
      }
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
    >
      <DownloadIcon />
      {!compact && <span>{label}</span>}
    </a>
  );
}

interface ExternalDownloaderButtonProps {
  postUrl: string;
  serviceName: string;
  serviceUrl: string;
  label?: string;
}

function copyTextSynchronously(text: string): boolean {
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);

  const selection = document.getSelection();
  const previousRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }

  document.body.removeChild(textarea);
  if (selection && previousRange) {
    selection.removeAllRanges();
    selection.addRange(previousRange);
  }
  return copied;
}

/**
 * Copies the saved post's canonical URL to the clipboard synchronously on click
 * (before the new tab steals document focus) and opens a third-party media
 * extractor (such as SaveFromIns or Cobalt) in a new tab.
 */
export function ExternalDownloaderButton({
  postUrl,
  serviceName,
  serviceUrl,
  label,
}: ExternalDownloaderButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const showCopiedNotice = () => {
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 3500);
  };

  const handleClick = () => {
    // Copy synchronously first so the clipboard is populated before the browser
    // shifts focus to the newly opened tab (which can reject async writeText).
    const copiedSync = copyTextSynchronously(postUrl);
    if (copiedSync) {
      showCopiedNotice();
      return;
    }

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(postUrl)
        .then(showCopiedNotice)
        .catch(() => {
          // The anchor still opens the third-party downloader cleanly.
        });
    }
  };

  const buttonText = copied
    ? "Link copied"
    : (label ?? `Download via ${serviceName}`);

  return (
    <>
      <a
        href={serviceUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleClick}
        className={`original-post-link download-action-btn${copied ? " is-copied" : ""}`}
        title={`Copies the post link and opens ${serviceName} in a new tab`}
      >
        <DownloadIcon />
        <span>{buttonText}</span>
      </a>
      <p
        className={`download-action-tip${copied ? " is-copied" : ""}`}
        role={copied ? "status" : undefined}
        aria-live={copied ? "polite" : undefined}
      >
        {copied
          ? `Link copied — paste it into ${serviceName} to download.`
          : `Tip: Clicking Download also copies the post link so you can paste it straight into ${serviceName}.`}
      </p>
    </>
  );
}
