"use client";

import type { LibraryCollection } from "../lib/saved-library-types";

interface CollectionNavigationProps {
  collections: LibraryCollection[];
  selectedId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
}

export function CollectionNavigation({
  collections,
  selectedId,
  loading,
  onSelect,
}: CollectionNavigationProps) {
  if (loading) {
    return (
      <span className="collection-loading" role="status" aria-live="polite">
        Loading collections…
      </span>
    );
  }

  const countFormatter = new Intl.NumberFormat();

  return (
    <nav className="collection-navigation" aria-label="Collections">
      {collections.map((collection) => (
        <button
          key={collection.id}
          type="button"
          data-slot="collection-item"
          onClick={() => onSelect(collection.id)}
          aria-current={selectedId === collection.id ? "page" : undefined}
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
  );
}