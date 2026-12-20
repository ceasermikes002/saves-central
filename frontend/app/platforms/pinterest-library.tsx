"use client";

import Link from "next/link";
import { CollectionNavigation } from "../components/collection-navigation";
import { ManualImportFreshness } from "../components/manual-import-freshness";
import {
  PlatformSearchBar,
  PlatformSearchFooter,
  PlatformSearchResults,
  usePlatformSearch,
} from "../components/platform-search";
import { PinterestPost } from "../components/platforms/pinterest-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { pinterestLibraryApi } from "../lib/platforms/pinterest-api";

export function PinterestLibrary() {
  const library = useSavedLibrary(pinterestLibraryApi);
  const search = usePlatformSearch("pinterest");
  const selectedCollection = library.selectedCollection;
  const isOther = selectedCollection?.id === "other";
  const numberFormatter = new Intl.NumberFormat();

  const handleSelectCollection = (collectionId: string) => {
    if (search.isSearchActive) {
      search.clearSearch();
    }
    library.selectCollection(collectionId);
  };

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">Pinterest</p>
            <ManualImportFreshness platform="pinterest" variant="inline" />
          </div>
          <h1>{selectedCollection?.name ?? "Saved pins"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Saved pins not assigned to a board.{" "}
              <Link
                href="/settings/pinterest"
                className="library-heading-note-link"
              >
                Organize in Settings
              </Link>
            </p>
          )}
        </div>
        <CollectionNavigation
          collections={library.collections}
          selectedId={library.selectedCollectionId}
          loading={library.loadingCollections}
          onSelect={handleSelectCollection}
        />
      </header>

      <PlatformSearchBar search={search} />

      {search.isSearchActive ? (
        <>
          <PlatformSearchResults search={search} />
          <PlatformSearchFooter search={search} />
        </>
      ) : (
        <>
          <div className="viewer-stage">
            <SavedPostViewer
              item={library.currentItem}
              pageData={library.pageData}
              itemIndex={library.itemIndex}
              loading={library.loadingItems || library.loadingCollections}
              error={library.error}
              emptyMessage={
                library.loadingCollections
                  ? "Loading boards…"
                  : "No Pinterest pins yet."
              }
              emptyDescription={
                library.loadingCollections
                  ? undefined
                  : "Request your Pinterest data export, unzip the pinterest folder, and upload the HTML files from pins/ (such as 0001.html) to browse your boards here."
              }
              emptyAction={
                library.loadingCollections ? undefined : (
                  <Link
                    href="/library?view=import&platform=pinterest"
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import Pinterest pins
                  </Link>
                )
              }
              emptyItemsMessage={
                isOther
                  ? "Pins outside boards appear here. Organize them anytime under Settings → Pinterest."
                  : selectedCollection?.source === "manual"
                    ? "Add pins to this custom collection under Settings → Pinterest."
                    : "No pins were found in this board."
              }
              onRetry={library.retry}
              onNavigate={library.navigate}
              renderItem={(pin) => <PinterestPost key={pin.id} post={pin} />}
            />
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved pins"
                : "Your Pinterest boards"}
            </span>
            <span>
              {library.pageData && library.pageData.totalPages > 0
                ? `Page ${numberFormatter.format(library.pageData.page)} of ${numberFormatter.format(library.pageData.totalPages)}`
                : ""}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
