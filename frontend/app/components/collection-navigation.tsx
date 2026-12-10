"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LibraryCollection } from "../lib/saved-library-types";

interface CollectionNavigationProps {
  collections: LibraryCollection[];
  selectedId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
}

interface ScrollOverflowState {
  hasOverflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
  hiddenRightCount: number;
}

const INITIAL_OVERFLOW_STATE: ScrollOverflowState = {
  hasOverflow: false,
  canScrollLeft: false,
  canScrollRight: false,
  hiddenRightCount: 0,
};

const OVERFLOW_EPSILON_PX = 2;
const MIN_SCROLL_STEP_PX = 160;
const SCROLL_STEP_RATIO = 0.72;

function ChevronIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d={direction === "left" ? "M10 3.5 5.5 8 10 12.5" : "M6 3.5 10.5 8 6 12.5"} />
    </svg>
  );
}

/**
 * Horizontal collection tab bar with explicit overflow affordances.
 *
 * When categories exceed the header's available width, renders edge fades and
 * left/right scroll buttons (including a count of off-screen categories to the
 * right) so users immediately see that additional categories exist without
 * relying on hidden OS scrollbars.
 */
export function CollectionNavigation({
  collections,
  selectedId,
  loading,
  onSelect,
}: CollectionNavigationProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState<ScrollOverflowState>(
    INITIAL_OVERFLOW_STATE,
  );
  const countFormatter = useMemo(() => new Intl.NumberFormat(), []);

  const measureOverflow = useCallback(() => {
    const shell = shellRef.current;
    const nav = navRef.current;
    if (!shell || !nav) return;

    // Compare total tab width against the outer shell width rather than nav's
    // clientWidth so mounting/unmounting the scroll buttons cannot oscillate
    // hasOverflow near the breakpoint.
    const hasOverflow = nav.scrollWidth > shell.clientWidth + OVERFLOW_EPSILON_PX;
    const maxScrollLeft = Math.max(0, nav.scrollWidth - nav.clientWidth);
    const canScrollLeft = hasOverflow && nav.scrollLeft > OVERFLOW_EPSILON_PX;
    const canScrollRight =
      hasOverflow && nav.scrollLeft < maxScrollLeft - OVERFLOW_EPSILON_PX;

    let hiddenRightCount = 0;
    if (canScrollRight) {
      const navRect = nav.getBoundingClientRect();
      const items = nav.querySelectorAll<HTMLButtonElement>(
        '[data-slot="collection-item"]',
      );
      for (const item of items) {
        const rect = item.getBoundingClientRect();
        // Count categories whose horizontal midpoint lies past the visible
        // viewport so genuinely obscured items are reported without flickering
        // on 1–2px subpixel overhangs.
        if (rect.left + rect.width * 0.5 > navRect.right + 1) {
          hiddenRightCount += 1;
        }
      }
    }

    setOverflow((previous) =>
      previous.hasOverflow === hasOverflow &&
      previous.canScrollLeft === canScrollLeft &&
      previous.canScrollRight === canScrollRight &&
      previous.hiddenRightCount === hiddenRightCount
        ? previous
        : {
            hasOverflow,
            canScrollLeft,
            canScrollRight,
            hiddenRightCount,
          },
    );
  }, []);

  useEffect(() => {
    if (loading || collections.length === 0) return;
    const shell = shellRef.current;
    const nav = navRef.current;
    if (!shell || !nav) return;

    const frameId = window.requestAnimationFrame(measureOverflow);
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(shell);
    observer.observe(nav);

    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measureOverflow();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [collections, loading, measureOverflow]);

  useEffect(() => {
    if (loading || collections.length === 0) return;
    const nav = navRef.current;
    if (!nav) return;

    // Translate vertical mouse-wheel scrolling over the tab strip into
    // horizontal scrolling while leaving horizontal trackpad gestures untouched.
    const handleWheel = (event: WheelEvent) => {
      const maxScrollLeft = nav.scrollWidth - nav.clientWidth;
      if (maxScrollLeft <= OVERFLOW_EPSILON_PX) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

      const scrollingRight = event.deltaY > 0;
      const canMove = scrollingRight
        ? nav.scrollLeft < maxScrollLeft - 1
        : nav.scrollLeft > 1;
      if (!canMove) return;

      event.preventDefault();
      nav.scrollLeft += event.deltaY;
    };

    nav.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      nav.removeEventListener("wheel", handleWheel);
    };
  }, [collections.length, loading]);

  useEffect(() => {
    if (!selectedId || loading) return;
    const nav = navRef.current;
    if (!nav) return;

    const activeItem = nav.querySelector<HTMLButtonElement>(
      '[aria-current="page"]',
    );
    if (!activeItem) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    activeItem.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [selectedId, collections.length, loading]);

  const handleScrollBy = (direction: -1 | 1) => {
    const nav = navRef.current;
    if (!nav) return;
    const step = Math.max(
      MIN_SCROLL_STEP_PX,
      Math.round(nav.clientWidth * SCROLL_STEP_RATIO),
    );
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    nav.scrollBy({
      left: direction * step,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  if (loading) {
    return (
      <span className="collection-loading" role="status" aria-live="polite">
        Loading collections…
      </span>
    );
  }

  if (collections.length === 0) {
    return null;
  }

  const navClassName = [
    "collection-navigation",
    overflow.canScrollLeft ? "has-fade-left" : "",
    overflow.canScrollRight ? "has-fade-right" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const rightButtonLabel =
    overflow.hiddenRightCount > 0
      ? `Scroll collections right (${countFormatter.format(overflow.hiddenRightCount)} more)`
      : "Scroll collections right";

  return (
    <div ref={shellRef} className="collection-navigation-shell">
      {overflow.hasOverflow && (
        <button
          type="button"
          data-slot="button"
          className="collection-scroll-button"
          disabled={!overflow.canScrollLeft}
          onClick={() => handleScrollBy(-1)}
          aria-label="Scroll collections left"
          title="Scroll collections left"
        >
          <ChevronIcon direction="left" />
        </button>
      )}

      <nav
        ref={navRef}
        className={navClassName}
        aria-label="Collections"
        onScroll={measureOverflow}
      >
        {collections.map((collection) => (
          <button
            key={collection.id}
            type="button"
            data-slot="collection-item"
            onClick={() => onSelect(collection.id)}
            aria-current={selectedId === collection.id ? "page" : undefined}
            title={
              collection.id === "other"
                ? "Saved items not in any collection"
                : undefined
            }
            className={`collection-link${selectedId === collection.id ? " is-active" : ""}`}
          >
            <span>{collection.name}</span>
            {typeof collection.itemCount === "number" && (
              <span className="collection-count">
                {countFormatter.format(collection.itemCount)}
              </span>
            )}
          </button>
        ))}
      </nav>

      {overflow.hasOverflow && (
        <button
          type="button"
          data-slot="button"
          className={`collection-scroll-button${overflow.hiddenRightCount > 0 ? " has-count" : ""}`}
          disabled={!overflow.canScrollRight}
          onClick={() => handleScrollBy(1)}
          aria-label={rightButtonLabel}
          title={
            overflow.hiddenRightCount > 0
              ? `${countFormatter.format(overflow.hiddenRightCount)} more ${overflow.hiddenRightCount === 1 ? "collection" : "collections"} — click or scroll right`
              : "Scroll collections right"
          }
        >
          {overflow.hiddenRightCount > 0 && (
            <span className="collection-scroll-more" aria-hidden="true">
              +{countFormatter.format(overflow.hiddenRightCount)}
            </span>
          )}
          <ChevronIcon direction="right" />
        </button>
      )}
    </div>
  );
}
