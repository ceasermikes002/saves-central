"use client";

import { CollectionNavigation } from "../components/collection-navigation";
import { InstagramPost } from "../components/platforms/instagram-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { instagramLibraryApi } from "../lib/platforms/instagram-api";

export function InstagramLibrary() {
  const library = useSavedLibrary(instagramLibraryApi);
  const selectedCollection = library.selectedCollection;
  const numberFormatter = new Intl.NumberFormat();

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <p className="section-label">Instagram</p>
          <h1>{selectedCollection?.name ?? "Saved posts"}</h1>
        </div>
        <CollectionNavigation
          collections={library.collections}
          selectedId={library.selectedCollectionId}
          loading={library.loadingCollections}
          onSelect={library.selectCollection}
        />
      </header>

      <div className="viewer-stage">
        <SavedPostViewer
          item={library.currentItem}
          pageData={library.pageData}
          itemIndex={library.itemIndex}
          loading={library.loadingItems || library.loadingCollections}
          error={library.error}
          emptyMessage={
            library.loadingCollections ? "Loading collections…" : "No collections yet."
          }
          emptyItemsMessage={
            selectedCollection?.id === "other"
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
    </div>
  );
}
