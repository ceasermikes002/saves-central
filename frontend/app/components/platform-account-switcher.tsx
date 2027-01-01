"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  MAX_ACCOUNT_LABEL_LENGTH,
  type AccountSlot,
  type DeletePlatformAccountResult,
  type PlatformAccount,
} from "../lib/platform-accounts-api";
import { ApiRequestError } from "../lib/saved-library-api";
import type { LibraryPlatform } from "../lib/saved-library-types";
import { ProBadge } from "./pro-badge";

function platformDisplayName(platform: LibraryPlatform): string {
  switch (platform) {
    case "instagram":
      return "Instagram";
    case "x":
      return "X";
    case "youtube":
      return "YouTube";
    case "pinterest":
      return "Pinterest";
    case "tiktok":
      return "TikTok";
  }
}

export interface PlatformAccountSwitcherProps {
  platform: LibraryPlatform;
  accounts: PlatformAccount[];
  selectedAccount: PlatformAccount | null;
  loading?: boolean;
  mutating?: boolean;
  multiAccountEnabled: boolean;
  billingLoaded?: boolean;
  /**
   * - `compact`: minimal header control for platform library views.
   * - `import`: target-account bar inside Import & sync panels.
   * - `manage`: full Settings management (switcher + Rename Main/Alt + Delete Alt).
   */
  mode?: "compact" | "import" | "manage";
  disabled?: boolean;
  onSelectAccount: (accountId: string) => void;
  onAddAlt: (label?: string) => Promise<PlatformAccount>;
  onRenameAccount?: (accountId: string, label: string) => Promise<PlatformAccount>;
  onDeleteAlt?: (accountId: string) => Promise<DeletePlatformAccountResult>;
  onAccountCreated?: (account: PlatformAccount) => void;
  onAccountDeleted?: (result: DeletePlatformAccountResult) => void;
  className?: string;
}

/**
 * Reusable `Main` / `Alt` social account switcher with optional Pro-gated `+ Add Alt`,
 * inline rename, and confirmed `Alt` deletion.
 */
export function PlatformAccountSwitcher({
  platform,
  accounts,
  selectedAccount,
  loading = false,
  mutating = false,
  multiAccountEnabled,
  billingLoaded = false,
  mode = "compact",
  disabled = false,
  onSelectAccount,
  onAddAlt,
  onRenameAccount,
  onDeleteAlt,
  onAccountCreated,
  onAccountDeleted,
  className,
}: PlatformAccountSwitcherProps) {
  const [showProNotice, setShowProNotice] = useState(false);
  const [panelState, setPanelState] = useState<{
    contextKey: string;
    mode: "idle" | "rename" | "delete";
  }>({ contextKey: "", mode: "idle" });
  const [renameDraft, setRenameDraft] = useState("");
  const [errorState, setErrorState] = useState<{
    contextKey: string;
    message: string;
  } | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const mainAccount = accounts.find((account) => account.slot === "main") ?? null;
  const altAccount = accounts.find((account) => account.slot === "alt") ?? null;
  const hasAlt = altAccount !== null;
  const platformName = platformDisplayName(platform);
  const countFormatter = new Intl.NumberFormat();

  // Derive active inline form & error scoped to the active platform/account so
  // switching accounts clears transient UI without a cascading effect render.
  const contextKey = `${platform}:${selectedAccount?.id ?? ""}`;
  const panelMode =
    panelState.contextKey === contextKey ? panelState.mode : "idle";
  const actionError =
    errorState?.contextKey === contextKey ? errorState.message : null;

  const setPanelMode = (mode: "idle" | "rename" | "delete") => {
    setPanelState({ contextKey, mode });
  };
  const setActionError = (message: string | null) => {
    setErrorState(message ? { contextKey, message } : null);
  };

  const busy = mutating || disabled;
  const isProLocked = billingLoaded && !multiAccountEnabled;

  const handleAddAltClick = async () => {
    if (busy) return;
    setActionError(null);
    setActionNotice(null);

    if (isProLocked) {
      setShowProNotice((current) => !current);
      return;
    }

    try {
      const created = await onAddAlt();
      setShowProNotice(false);
      setActionNotice(
        mode === "manage"
          ? `Added "${created.label}" account for ${platformName}.`
          : null,
      );
      onAccountCreated?.(created);
    } catch (caught: unknown) {
      if (
        caught instanceof ApiRequestError &&
        (caught.status === 402 || caught.code === "pro_required")
      ) {
        setShowProNotice(true);
        return;
      }
      setActionError(
        caught instanceof Error
          ? caught.message
          : `Could not add an Alt ${platformName} account.`,
      );
    }
  };

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedAccount || !onRenameAccount || busy) return;

    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    if (trimmed === selectedAccount.label) {
      setPanelMode("idle");
      return;
    }

    setActionError(null);
    setActionNotice(null);
    try {
      const updated = await onRenameAccount(selectedAccount.id, trimmed);
      setPanelMode("idle");
      setActionNotice(`Renamed account to "${updated.label}".`);
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not rename this account.",
      );
    }
  };

  const handleDeleteConfirm = async () => {
    if (!altAccount || !onDeleteAlt || busy) return;

    setActionError(null);
    setActionNotice(null);
    try {
      const deletedLabel = altAccount.label;
      const result = await onDeleteAlt(altAccount.id);
      setPanelMode("idle");
      setActionNotice(
        `Deleted "${deletedLabel}" (${countFormatter.format(result.deletedItems)} ${result.deletedItems === 1 ? "save" : "saves"} removed).`,
      );
      onAccountDeleted?.(result);
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not delete this Alt account.",
      );
    }
  };

  if (loading && accounts.length === 0) {
    if (mode === "compact") {
      return null;
    }
    return (
      <div
        className={`account-switcher-bar is-${mode}${className ? ` ${className}` : ""}`}
        aria-busy="true"
      >
        <span className="account-switcher-loading">Loading accounts…</span>
      </div>
    );
  }

  const renderSegmentedAccounts = () => (
    <div
      className={`account-segmented${mode === "compact" ? " is-compact" : ""}`}
      role="group"
      aria-label={`${platformName} social account`}
    >
      {accounts.map((account) => {
        const active = selectedAccount?.id === account.id;
        return (
          <button
            key={account.id}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => {
              setShowProNotice(false);
              setActionError(null);
              setActionNotice(null);
              onSelectAccount(account.id);
            }}
            className={`account-segmented-pill${active ? " is-active" : ""}`}
          >
            <span className="account-segmented-label">{account.label}</span>
            {mode === "manage" ? (
              <span className="account-segmented-count">
                {countFormatter.format(account.itemCount)}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );

  const renderAddAltButton = () => (
    <button
      type="button"
      disabled={busy}
      onClick={() => void handleAddAltClick()}
      className={`account-add-alt-btn${mode === "compact" ? " is-compact" : ""}`}
      title={
        isProLocked
          ? `Add a second ${platformName} account (Saves Central Pro)`
          : `Add a second isolated ${platformName} account`
      }
    >
      <span>{mutating ? "Adding…" : "+ Add Alt"}</span>
      {isProLocked ? <ProBadge size="sm" /> : null}
    </button>
  );

  if (mode === "compact") {
    return (
      <div
        className={`account-switcher-compact${className ? ` ${className}` : ""}`}
      >
        <div className="account-switcher-compact-row">
          {hasAlt ? renderSegmentedAccounts() : renderAddAltButton()}
        </div>

        {showProNotice && (
          <div className="account-pro-popover" role="status" aria-live="polite">
            <div className="account-pro-popover-copy">
              <strong>Second {platformName} account requires Pro</strong>
              <span>
                Keep an isolated Alt account for {platformName} with its own
                saves, collections, and syncs.
              </span>
            </div>
            <div className="account-pro-popover-actions">
              <Link
                href="/settings/billing"
                className="account-pro-upgrade-link"
              >
                Upgrade to Pro
              </Link>
              <button
                type="button"
                className="account-inline-dismiss"
                onClick={() => setShowProNotice(false)}
                aria-label="Dismiss upgrade notice"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {actionError && (
          <p className="account-switcher-error" role="alert">
            {actionError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`account-switcher-bar is-${mode}${className ? ` ${className}` : ""}`}
    >
      <div className="account-switcher-top">
        <div className="account-switcher-left">
          <span className="account-switcher-eyebrow">
            {mode === "import" ? "Target account" : `${platformName} account`}
          </span>

          <div className="account-switcher-controls">
            {hasAlt ? (
              renderSegmentedAccounts()
            ) : (
              <>
                <span className="account-single-pill">
                  <span>{mainAccount?.label ?? "Main"}</span>
                  {mode === "manage" && mainAccount ? (
                    <span className="account-segmented-count">
                      {countFormatter.format(mainAccount.itemCount)}
                    </span>
                  ) : null}
                </span>
                {renderAddAltButton()}
              </>
            )}
          </div>
        </div>

        {mode === "manage" && selectedAccount && panelMode === "idle" && (
          <div className="account-manage-links">
            {onRenameAccount && (
              <button
                type="button"
                disabled={busy}
                className="collection-manage-link"
                onClick={() => {
                  setRenameDraft(selectedAccount.label);
                  setPanelMode("rename");
                  setActionError(null);
                  setActionNotice(null);
                }}
              >
                Rename
              </button>
            )}
            {selectedAccount.slot === "alt" && onDeleteAlt && (
              <button
                type="button"
                disabled={busy}
                className="collection-manage-link is-danger"
                onClick={() => {
                  setPanelMode("delete");
                  setActionError(null);
                  setActionNotice(null);
                }}
              >
                Delete Alt
              </button>
            )}
          </div>
        )}
      </div>

      {mode === "manage" &&
        selectedAccount &&
        panelMode === "rename" &&
        onRenameAccount && (
          <form
            className="collection-inline-form is-compact account-inline-panel"
            onSubmit={handleRenameSubmit}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setPanelMode("idle");
                setActionError(null);
              }
            }}
          >
            <input
              type="text"
              aria-label={`Rename ${selectedAccount.slot === "main" ? "Main" : "Alt"} account`}
              value={renameDraft}
              onChange={(event) => setRenameDraft(event.target.value)}
              maxLength={MAX_ACCOUNT_LABEL_LENGTH}
              placeholder={selectedAccount.slot === "main" ? "Main" : "Alt"}
              autoFocus
              disabled={busy}
              className="organize-input"
            />
            <Button
              type="submit"
              size="sm"
              disabled={busy || renameDraft.trim().length === 0}
            >
              {mutating ? "Saving…" : "Save name"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setPanelMode("idle");
                setActionError(null);
              }}
            >
              Cancel
            </Button>
          </form>
        )}

      {mode === "manage" &&
        altAccount &&
        selectedAccount?.id === altAccount.id &&
        panelMode === "delete" &&
        onDeleteAlt && (
          <div className="collection-delete-confirm account-inline-panel" role="alert">
            <span>
              Permanently delete <strong>&ldquo;{altAccount.label}&rdquo;</strong>?
              This permanently removes{" "}
              {altAccount.itemCount > 0 || altAccount.collectionCount > 0
                ? `${countFormatter.format(altAccount.itemCount)} ${altAccount.itemCount === 1 ? "save" : "saves"} and ${countFormatter.format(altAccount.collectionCount)} ${altAccount.collectionCount === 1 ? "collection" : "collections"}`
                : "all saves, collections, and sync connections"}{" "}
              in this Alt account. Your Main account is untouched.
            </span>
            <div className="collection-inline-actions">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => void handleDeleteConfirm()}
              >
                {mutating ? "Deleting…" : "Delete Alt account"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setPanelMode("idle");
                  setActionError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

      {showProNotice && (
        <div className="account-pro-popover" role="status" aria-live="polite">
          <div className="account-pro-popover-copy">
            <strong>Add a second {platformName} account with Pro</strong>
            <span>
              Maintain a separate Alt account per platform with isolated saves,
              collections, and syncs. Included with Saves Central Pro and
              Founding Member plans.
            </span>
          </div>
          <div className="account-pro-popover-actions">
            <Link
              href="/settings/billing"
              className="landing-btn-primary landing-btn-sm account-pro-upgrade-btn"
            >
              Upgrade to Pro
            </Link>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowProNotice(false)}
            >
              Not now
            </Button>
          </div>
        </div>
      )}

      {actionError && (
        <p className="account-switcher-error" role="alert">
          {actionError}
        </p>
      )}

      {!actionError && actionNotice && (
        <p className="account-switcher-notice" role="status" aria-live="polite">
          {actionNotice}
        </p>
      )}
    </div>
  );
}

/**
 * Calm banner rendered when the user views or targets an `Alt` account after their
 * Pro subscription has expired. Explains what remains available vs. what requires renewal.
 */
export function AltReadOnlyBanner({
  accountLabel,
  context = "library",
}: {
  accountLabel: string;
  context?: "library" | "import" | "settings";
}) {
  const detail =
    context === "import"
      ? `Importing and syncing into “${accountLabel}” is paused until you renew Saves Central Pro.`
      : context === "settings"
        ? `Creating or renaming collections and moving saves inside “${accountLabel}” is paused until you renew Saves Central Pro. You can still browse, search, rename this account, delete custom collections, or delete this Alt account.`
        : `“${accountLabel}” is in read-only mode until Saves Central Pro is renewed. You can still browse, search, rename, and delete it anytime.`;

  return (
    <div className="alt-readonly-banner" role="status" aria-live="polite">
      <div className="alt-readonly-banner-copy">
        <strong>Read-only Alt account</strong>
        <span>{detail}</span>
      </div>
      <Link href="/settings/billing" className="alt-readonly-banner-cta">
        Renew Pro
      </Link>
    </div>
  );
}

/**
 * Top-level `Main | Alt` segmented switcher for All Saves.
 * Never rendered unless the user has at least one `Alt` account across any platform.
 */
export function AccountSlotSwitcher({
  value,
  mainLabel = "Main",
  altLabel = "Alt",
  onChange,
}: {
  value: AccountSlot;
  mainLabel?: string;
  altLabel?: string;
  onChange: (slot: AccountSlot) => void;
}) {
  return (
    <div
      className="all-saves-account-slot"
      role="group"
      aria-label="Account scope"
    >
      <button
        type="button"
        data-slot="collection-item"
        aria-pressed={value === "main"}
        onClick={() => onChange("main")}
        className={`all-saves-mode-pill${value === "main" ? " is-active" : ""}`}
      >
        <span>{mainLabel}</span>
      </button>
      <button
        type="button"
        data-slot="collection-item"
        aria-pressed={value === "alt"}
        onClick={() => onChange("alt")}
        className={`all-saves-mode-pill${value === "alt" ? " is-active" : ""}`}
      >
        <span>{altLabel}</span>
      </button>
    </div>
  );
}
