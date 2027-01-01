"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CollectionNavigation } from "../components/collection-navigation";
import { ManualImportFreshness } from "../components/manual-import-freshness";
import {
  AltReadOnlyBanner,
  PlatformAccountSwitcher,
} from "../components/platform-account-switcher";
import {
  PlatformSearchBar,
  PlatformSearchFooter,
  PlatformSearchResults,
  usePlatformSearch,
} from "../components/platform-search";
import { TikTokPost } from "../components/platforms/tiktok-post";
import { SavedPostViewer } from "../components/saved-post-viewer";
import { useSharedBillingStatus } from "../hooks/use-billing-status";
import {
  syncAccountIdInUrl,
  usePlatformAccounts,
} from "../hooks/use-platform-accounts";
import { useSavedLibrary } from "../hooks/use-saved-library";
import { tiktokLibraryApi } from "../lib/platforms/tiktok-api";

export function TikTokLibrary() {
  const searchParams = useSearchParams();
  const initialAccountId =
    searchParams.get("account_id") ?? searchParams.get("accountId");

  const billing = useSharedBillingStatus();
  const accountsState = usePlatformAccounts({
    platform: "tiktok",
    initialAccountId,
  });
  const activeAccountId = accountsState.queryAccountId;
  const isAltSelected = accountsState.selectedAccount?.slot === "alt";
  const isAltReadOnly =
    isAltSelected && billing.loaded && !billing.multiAccountEnabled;

  const library = useSavedLibrary(tiktokLibraryApi, activeAccountId);
  const search = usePlatformSearch("tiktok", activeAccountId);
  const selectedCollection = library.selectedCollection;
  const isOther = selectedCollection?.id === "other";
  const numberFormatter = new Intl.NumberFormat();

  const handleSelectAccount = (accountId: string) => {
    const target = accountsState.accounts.find((a) => a.id === accountId);
    accountsState.selectAccount(accountId);
    syncAccountIdInUrl(target?.slot === "alt" ? accountId : null);
  };

  const handleSelectCollection = (collectionId: string) => {
    if (search.isSearchActive) {
      search.clearSearch();
    }
    library.selectCollection(collectionId);
  };

  const settingsHref =
    isAltSelected && accountsState.selectedAccount
      ? `/settings/tiktok?accountId=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/settings/tiktok";
  const importHref =
    isAltSelected && accountsState.selectedAccount
      ? `/library?view=import&platform=tiktok&account_id=${encodeURIComponent(accountsState.selectedAccount.id)}`
      : "/library?view=import&platform=tiktok";

  return (
    <div className="library">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-section-meta">
            <p className="section-label">TikTok</p>
            <PlatformAccountSwitcher
              platform="tiktok"
              accounts={accountsState.accounts}
              selectedAccount={accountsState.selectedAccount}
              loading={accountsState.loading}
              mutating={accountsState.mutating}
              multiAccountEnabled={billing.multiAccountEnabled}
              billingLoaded={billing.loaded}
              mode="compact"
              onSelectAccount={handleSelectAccount}
              onAddAlt={accountsState.addAlt}
              onAccountCreated={(created) => syncAccountIdInUrl(created.id)}
            />
            <ManualImportFreshness
              platform="tiktok"
              accountId={activeAccountId}
              variant="inline"
            />
          </div>
          <h1>{selectedCollection?.name ?? "Favorite videos"}</h1>
          {isOther && (
            <p className="library-heading-note">
              Uncategorized favorites—and videos from private TikTok
              collections, whose names are preserved without their contents
              (unlike public collections)—start here.{" "}
              <Link href={settingsHref} className="library-heading-note-link">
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

      {isAltReadOnly && accountsState.selectedAccount ? (
        <div className="library-banner-strip">
          <AltReadOnlyBanner
            accountLabel={accountsState.selectedAccount.label}
            context="library"
          />
        </div>
      ) : null}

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
                  : isAltSelected && accountsState.selectedAccount
                    ? `No TikTok saves in “${accountsState.selectedAccount.label}” yet.`
                    : "No TikTok saves yet."
              }
              emptyDescription={
                library.loadingCollections
                  ? undefined
                  : "Import your TikTok user_data_tiktok.json export to browse your Favorite Videos and pre-imported collections here."
              }
              emptyAction={
                library.loadingCollections || isAltReadOnly ? undefined : (
                  <Link
                    href={importHref}
                    className="landing-btn-primary landing-btn-sm"
                  >
                    Import TikTok favorites
                  </Link>
                )
              }
              emptyItemsMessage={
                isOther
                  ? "All TikTok favorites have been organized into collections."
                  : "This collection is empty. For private TikTok collections, collection names are preserved while their videos import into Other (unlike public collections)—move them here under Settings → TikTok."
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
