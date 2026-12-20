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
import { YouTubePost } from "../components/platforms/youtube-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { youtubeLibraryApi } from "../lib/platforms/youtube-api";

export function YouTubeLibrary() {
  const library = useSavedLibrary(youtubeLibraryApi);
  const search = usePlatformSearch("youtube");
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
            <p className="section-label">YouTube</p>
            <ManualImportFreshness platform="youtube" variant="inline" />
          </div>
          <h1>{selectedCollection?.name ?? "Saved videos"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Saved videos not in any playlist.{" "}
              <Link
                href="/settings/youtube"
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
                  ? "Loading playlists…"
                  : "No YouTube saves yet."
              }
              emptyDescription={
                library.loadingCollections
                  ? undefined
                  : "Import your Google Takeout YouTube playlist CSVs (Watch later, custom playlists, and playlists.csv) to watch and search them here."
              }
              emptyAction={
                library.loadingCollections ? undefined : (
                  <Link
                    href="/library?view=import&platform=youtube"
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import YouTube playlists
                  </Link>
                )
              }
              emptyItemsMessage={
                isOther
                  ? "Videos outside playlists appear here. Organize them anytime under Settings → YouTube."
                  : selectedCollection?.source === "manual"
                    ? "Add videos to this custom collection under Settings → YouTube."
                    : "No videos were found in this playlist."
              }
              onRetry={library.retry}
              onNavigate={library.navigate}
              renderItem={(video) => <YouTubePost key={video.id} post={video} />}
            />
          </div>

          <footer className="library-footer">
            <span className="library-footer-position">
              {library.pageData
                ? library.pageData.items.length > 0
                  ? `${numberFormatter.format(library.itemIndex + 1)} of ${numberFormatter.format(library.pageData.items.length)} in this page`
                  : "No saved videos"
                : "Your YouTube playlists"}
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
