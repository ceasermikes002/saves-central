"use client";

import { Select } from "@base-ui/react/select";
import type { LibraryCollection } from "../lib/saved-library-types";

interface CollectionSelectProps {
  collections: LibraryCollection[];
  value: string;
  onChange: (collectionId: string) => void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * Custom-styled dropdown selector for choosing a destination collection.
 * Built on `@base-ui/react/select` for accessible keyboard navigation and
 * consistent typography, spacing, and surface styling across platforms.
 */
export function CollectionSelect({
  collections,
  value,
  onChange,
  ariaLabel,
  placeholder = "Choose collection",
  disabled = false,
  compact = false,
}: CollectionSelectProps) {
  const selected = collections.find((entry) => entry.id === value) ?? null;
  const countFormatter = new Intl.NumberFormat();

  return (
    <Select.Root
      value={value || null}
      onValueChange={(nextValue) => {
        if (typeof nextValue === "string") {
          onChange(nextValue);
        }
      }}
      disabled={disabled || collections.length === 0}
    >
      <Select.Trigger
        aria-label={ariaLabel}
        className={`collection-select-trigger${compact ? " is-compact" : ""}`}
      >
        <Select.Value className="collection-select-value">
          {selected ? selected.name : placeholder}
        </Select.Value>
        <Select.Icon className="collection-select-chevron" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="none">
            <path d="M4.25 6.25 8 10l3.75-3.75" />
          </svg>
        </Select.Icon>
      </Select.Trigger>

      <Select.Portal>
        <Select.Positioner
          align="start"
          sideOffset={6}
          className="collection-select-positioner"
        >
          <Select.Popup className="collection-select-popup">
            <Select.List className="collection-select-list">
              {collections.map((collection) => (
                <Select.Item
                  key={collection.id}
                  value={collection.id}
                  className="collection-select-item"
                >
                  <Select.ItemText className="collection-select-item-label">
                    {collection.name}
                  </Select.ItemText>
                  <span className="collection-select-item-meta">
                    <span className="collection-select-item-count">
                      {countFormatter.format(collection.itemCount)}
                    </span>
                    <Select.ItemIndicator
                      className="collection-select-check"
                      aria-hidden="true"
                    >
                      <svg viewBox="0 0 16 16" fill="none">
                        <path d="M3.5 8.5 6.5 11.5 12.5 4.75" />
                      </svg>
                    </Select.ItemIndicator>
                  </span>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
