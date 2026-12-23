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
import { TikTokPost } from "../components/platforms/tiktok-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { tiktokLibraryApi } from "../lib/platforms/tiktok-api";

export function TikTokLibrary() {
  const library = useSavedLibrary(tiktokLibraryApi);
  const search = usePlatformSearch("tiktok");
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
            <p className="section-label">TikTok</p>
            <ManualImportFreshness platform="tiktok" variant="inline" />
          </div>
          <h1>{selectedCollection?.name ?? "Favorite videos"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Uncategorized TikTok favorites start here.{" "}
              <Link
                href="/settings/tiktok"
                className="library-heading-note-link"
              >
                Organize into collections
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
                  : "No TikTok saves yet."
              }
              emptyDescription={
                library.loadingCollections
                  ? undefined
                  : "Import your TikTok user_data_tiktok.json export to browse your Favorite Videos and pre-imported collections here."
              }
              emptyAction={
                library.loadingCollections ? undefined : (
                  <Link
                    href="/library?view=import&platform=tiktok"
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import TikTok favorites
                  </Link>
                )
              }
              emptyItemsMessage={
                isOther
                  ? "All TikTok favorites have been organized into collections."
                  : "This collection is empty. Move favorites from Other under Settings → TikTok."
              }
              onRetry={library.retry}
              onNavigate={library.navigate}
              renderItem={(video) => <TikTokPost key={video.id} post={video} />}
            />
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved videos"
                : "Your TikTok favorites"}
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
