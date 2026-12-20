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
import { InstagramPost } from "../components/platforms/instagram-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { instagramLibraryApi } from "../lib/platforms/instagram-api";

export function InstagramLibrary() {
  const library = useSavedLibrary(instagramLibraryApi);
  const search = usePlatformSearch("instagram");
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
            <p className="section-label">Instagram</p>
            <ManualImportFreshness platform="instagram" variant="inline" />
          </div>
          <h1>{selectedCollection?.name ?? "Saved posts"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Saved posts not in any collection.{" "}
              <Link
                href="/settings/instagram"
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
                  ? "Loading collections…"
                  : "No Instagram saves yet."
              }
              emptyDescription={
                library.loadingCollections
                  ? undefined
                  : "Import your Instagram JSON export to browse your saved posts and collections here."
              }
              emptyAction={
                library.loadingCollections ? undefined : (
                  <Link
                    href="/library?view=import&platform=instagram"
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import Instagram saves
                  </Link>
                )
              }
              emptyItemsMessage={
                isOther
                  ? "Saved posts outside your collections appear here. Organize them anytime under Settings → Instagram."
                  : selectedCollection?.source === "manual"
                    ? "Add posts to this custom collection under Settings → Instagram."
                    : "Save something on Instagram and it will appear in this collection."
              }
              onRetry={library.retry}
              onNavigate={library.navigate}
              renderItem={(post) => <InstagramPost key={post.id} post={post} />}
            />
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved posts"
                : "Your saved posts"}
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
