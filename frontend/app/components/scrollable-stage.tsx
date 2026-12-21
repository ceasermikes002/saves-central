"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const OVERFLOW_THRESHOLD_PX = 40;

interface ScrollableStageProps {
  /** Class list applied to the actual scrolling element (e.g. `viewer-stage import-stage`). */
  className: string;
  /** Value that changes when the stage swaps views/tabs so overflow is re-measured immediately. */
  resetKey?: string;
  /** Accessible label and tooltip for the floating downward scroll cue button. */
  hintLabel?: string;
  children: ReactNode;
}

function DownArrowIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M8 3.25v9" />
      <path d="m4.25 8.75 3.75 3.75 3.75-3.75" />
    </svg>
  );
}

/**
 * Wraps an internally-scrollable workspace stage (Import, Settings) and renders a subtle
 * floating down-arrow cue at the bottom edge whenever additional content exists below the fold.
 * Automatically fades away once the user scrolls near the bottom or when everything fits.
 */
export function ScrollableStage({
  className,
  resetKey,
  hintLabel = "Scroll down for more",
  children,
}: ScrollableStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;

    const measureOverflow = () => {
      const remaining =
        element.scrollHeight - element.scrollTop - element.clientHeight;
      setHasMoreBelow(remaining > OVERFLOW_THRESHOLD_PX);
    };

    let rafId = window.requestAnimationFrame(measureOverflow);

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measureOverflow);
    };

    element.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(element);
      const firstChild = element.firstElementChild;
      if (firstChild) {
        resizeObserver.observe(firstChild);
      }
    }

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(scheduleMeasure)
        : null;
    mutationObserver?.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      element.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [resetKey]);

  const handleScrollDown = () => {
    const element = stageRef.current;
    if (!element) return;
    const step = Math.max(240, Math.round(element.clientHeight * 0.65));
    element.scrollBy({ top: step, behavior: "smooth" });
  };

  return (
    <div className="scrollable-stage-wrap">
      <div ref={stageRef} className={className}>
        {children}
      </div>
      <div
        className={`scroll-down-cue-bar${hasMoreBelow ? " is-visible" : ""}`}
        aria-hidden={!hasMoreBelow}
      >
        <button
          type="button"
          tabIndex={hasMoreBelow ? 0 : -1}
          onClick={handleScrollDown}
          aria-label={hintLabel}
          title={hintLabel}
          className="scroll-down-cue-button"
        >
          <DownArrowIcon />
        </button>
      </div>
    </div>
  );
}
