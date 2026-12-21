"use client";

import { useRef, useState } from "react";
import type { GuideVideoSpec } from "../lib/guide-videos";

const PLAYBACK_RATES = [1, 1.5, 2] as const;
type PlaybackRate = (typeof PLAYBACK_RATES)[number];

interface GuideVideoPlayerProps {
  video: GuideVideoSpec;
  /** `article` fits full-width public guide pages; `compact` fits inside Import drawers. */
  variant?: "article" | "compact";
  /** Optional caption override when surrounding copy already explains the steps. */
  showCaption?: boolean;
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M8 5.75v12.5a.75.75 0 0 0 1.14.64l10.25-6.25a.75.75 0 0 0 0-1.28L9.14 5.11A.75.75 0 0 0 8 5.75Z" />
    </svg>
  );
}

function FilmIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <rect x="2.75" y="4.25" width="14.5" height="11.5" rx="2.25" />
      <path d="m8.75 7.75 4 2.25-4 2.25v-4.5Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Responsive 16:9 HTML5 player for silent platform export walkthrough videos.
 * Uses `#t=0.001` with `preload="metadata"` so Safari, Chrome, and Firefox render
 * the opening frame as a crisp preview without pre-downloading full video bytes.
 */
export function GuideVideoPlayer({
  video,
  variant = "article",
  showCaption = true,
}: GuideVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<PlaybackRate>(1);

  const handleOverlayPlay = () => {
    const element = videoRef.current;
    if (!element) return;
    element.playbackRate = playbackRate;
    setHasStarted(true);
    void element.play().catch(() => {
      // Fall back to native controls if autoplay/play is blocked by browser policy.
      setHasStarted(false);
    });
  };

  const handleSpeedSelect = (rate: PlaybackRate) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const handleSyncRate = () => {
    if (videoRef.current && videoRef.current.playbackRate !== playbackRate) {
      videoRef.current.playbackRate = playbackRate;
    }
  };

  return (
    <figure className={`guide-video-card is-${variant}`}>
      <div className="guide-video-bar">
        <div className="guide-video-title-wrap">
          <span className="guide-video-icon" aria-hidden="true">
            <FilmIcon />
          </span>
          <span className="guide-video-title">{video.title}</span>
          <span className="guide-video-duration">{video.durationLabel}</span>
        </div>

        <div
          className="guide-video-speeds"
          role="group"
          aria-label="Playback speed"
        >
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              aria-pressed={playbackRate === rate}
              onClick={() => handleSpeedSelect(rate)}
              className={`guide-video-speed-btn${playbackRate === rate ? " is-active" : ""}`}
            >
              {rate}×
            </button>
          ))}
        </div>
      </div>

      <div className="guide-video-frame">
        <video
          ref={videoRef}
          src={`${video.src}#t=0.001`}
          controls
          muted
          playsInline
          preload="metadata"
          width={video.width}
          height={video.height}
          aria-label={video.title}
          onPlay={() => {
            setHasStarted(true);
            handleSyncRate();
          }}
          onLoadedMetadata={handleSyncRate}
          className="guide-video-element"
        />

        {!hasStarted && (
          <button
            type="button"
            onClick={handleOverlayPlay}
            aria-label={`Play ${video.title} (${video.durationLabel})`}
            className="guide-video-play-overlay"
          >
            <span className="guide-video-play-circle" aria-hidden="true">
              <PlayIcon />
            </span>
            <span className="guide-video-play-label">
              Watch walkthrough · {video.durationLabel}
            </span>
          </button>
        )}
      </div>

      {showCaption && (
        <figcaption className="guide-video-caption">{video.caption}</figcaption>
      )}
    </figure>
  );
}
