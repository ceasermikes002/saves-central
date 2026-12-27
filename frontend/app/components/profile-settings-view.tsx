"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AvatarPack } from "@winkfold/avatars";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  deleteAccount,
  getAccountOverview,
  updateAccountProfile,
  type AccountOverview,
} from "../lib/account-api";
import {
  DEFAULT_AVATAR_SHAPE,
  getEditableWinkfoldConfig,
  parseUserAvatarImage,
  pickRandomAvatarConfig,
  resolveActiveAvatarMeta,
  serializeWinkfoldAvatarConfig,
  type WinkfoldAvatarConfig,
} from "../lib/avatar";
import { AvatarCustomizer } from "./avatar-customizer";
import { PasswordInput } from "./password-input";
import { ProBadge } from "./pro-badge";
import { useSettingsUser } from "./settings-shell";
import { UserAvatar } from "./user-avatar";
import {
  clearBillingStatusCache,
  useBillingStatus,
} from "../hooks/use-billing-status";

const MAX_DISPLAY_NAME_LENGTH = 80;
const DELETE_CONFIRMATION_WORD = "DELETE";

function formatMemberDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(
    parsed,
  );
}

export function ProfileSettingsView() {
  const router = useRouter();
  const { user, setUser } = useSettingsUser();

  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nameDraft, setNameDraft] = useState(user.name ?? "");
  const [savingName, setSavingName] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [avatarOpen, setAvatarOpen] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState<WinkfoldAvatarConfig>(() =>
    getEditableWinkfoldConfig(user.image),
  );
  const [avatarPack, setAvatarPack] = useState<AvatarPack>(
    () => resolveActiveAvatarMeta(user).pack,
  );
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarNotice, setAvatarNotice] = useState<string | null>(null);

  const [deleteExpanded, setDeleteExpanded] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    getAccountOverview(controller.signal)
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setNameDraft(data.user.name ?? "");
        setUser(data.user);
        setLoadError(null);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setLoadError(
          caught instanceof Error
            ? caught.message
            : "Could not load account details.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [setUser]);

  const handleSaveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (savingName) return;

    setSavingName(true);
    setSaveError(null);
    setSaveNotice(null);

    try {
      const trimmed = nameDraft.trim();
      const updated = await updateAccountProfile({
        name: trimmed.length > 0 ? trimmed : null,
      });
      setUser(updated);
      setNameDraft(updated.name ?? "");
      setOverview((current) =>
        current ? { ...current, user: updated } : current,
      );
      setSaveNotice("Profile updated.");
      router.refresh();
    } catch (caught) {
      setSaveError(
        caught instanceof Error
          ? caught.message
          : "Could not update your profile.",
      );
    } finally {
      setSavingName(false);
    }
  };

  const handleDeleteAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (deleting) return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount({
        password: deletePassword,
        confirmation: deleteConfirmation.trim(),
      });
      clearBillingStatusCache();
      router.replace("/");
      router.refresh();
    } catch (caught) {
      setDeleting(false);
      setDeleteError(
        caught instanceof Error
          ? caught.message
          : "Could not delete your account.",
      );
    }
  };

  const activeUser = overview?.user ?? user;
  const {
    status: billingStatus,
    isPro,
    isEarlyAdopter,
    loaded: billingLoaded,
  } = useBillingStatus(activeUser.id);
  const subscription = billingStatus?.subscription ?? null;
  const isSubscriptionActiveForDeletion = Boolean(
    subscription &&
      (subscription.status === "active" ||
        subscription.status === "trialing" ||
        subscription.status === "past_due"),
  );
  const hasActivePolarSubscription = Boolean(
    isSubscriptionActiveForDeletion && subscription?.provider === "polar",
  );
  const activeMobileStorePlatform = isSubscriptionActiveForDeletion
    ? subscription?.management_platform === "ios" ||
      subscription?.provider === "apple"
      ? "ios"
      : subscription?.management_platform === "android" ||
          subscription?.provider === "google"
        ? "android"
        : null
    : null;
  const hasPassword = overview?.hasPassword ?? true;
  const memberSince = formatMemberDate(overview?.user.createdAt ?? null);
  const countFormatter = useMemo(() => new Intl.NumberFormat(), []);
  const normalizedDraft = nameDraft.trim();
  const currentSavedName = (activeUser.name ?? "").trim();
  const hasNameChanges = normalizedDraft !== currentSavedName;

  const parsedSavedAvatar = parseUserAvatarImage(activeUser.image);
  const savedAvatarImage =
    parsedSavedAvatar.kind === "winkfold"
      ? serializeWinkfoldAvatarConfig(parsedSavedAvatar.config)
      : parsedSavedAvatar.kind === "url"
        ? parsedSavedAvatar.url
        : null;
  const draftAvatarImage = serializeWinkfoldAvatarConfig(avatarDraft);
  const hasAvatarChanges = draftAvatarImage !== savedAvatarImage;

  const openAvatarCustomizer = () => {
    const initialConfig = getEditableWinkfoldConfig(activeUser.image);
    setAvatarDraft(initialConfig);
    setAvatarPack(resolveActiveAvatarMeta(activeUser, initialConfig).pack);
    setAvatarError(null);
    setAvatarNotice(null);
    setAvatarOpen(true);
  };

  const closeAvatarCustomizer = () => {
    setAvatarOpen(false);
    setAvatarDraft(getEditableWinkfoldConfig(activeUser.image));
    setAvatarError(null);
  };

  const handleSaveAvatar = async () => {
    if (savingAvatar || !hasAvatarChanges) return;

    setSavingAvatar(true);
    setAvatarError(null);
    setAvatarNotice(null);

    try {
      const updated = await updateAccountProfile({
        image: draftAvatarImage,
      });
      setUser(updated);
      setOverview((current) =>
        current ? { ...current, user: updated } : current,
      );
      setAvatarDraft(getEditableWinkfoldConfig(updated.image));
      setAvatarOpen(false);
      setAvatarNotice("Avatar updated.");
      router.refresh();
    } catch (caught) {
      setAvatarError(
        caught instanceof Error
          ? caught.message
          : "Could not update your avatar.",
      );
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleShuffleAvatar = () => {
    const randomized = pickRandomAvatarConfig(avatarDraft);
    setAvatarDraft(randomized);
    setAvatarPack(resolveActiveAvatarMeta(activeUser, randomized).pack);
    setAvatarError(null);
  };

  const handleResetAvatar = () => {
    const resetConfig: WinkfoldAvatarConfig = { shape: DEFAULT_AVATAR_SHAPE };
    setAvatarDraft(resetConfig);
    setAvatarPack(resolveActiveAvatarMeta(activeUser, resetConfig).pack);
    setAvatarError(null);
  };

  const canConfirmDelete =
    deleteConfirmation.trim() === DELETE_CONFIRMATION_WORD &&
    (!hasPassword || deletePassword.length > 0) &&
    !deleting;

  return (
    <div className="settings-workbench">
      {loadError && (
        <p className="import-error" role="alert">
          {loadError}
        </p>
      )}

      <section className="settings-section" aria-labelledby="profile-identity-heading">
        <div className="settings-section-header">
          <h2 id="profile-identity-heading" className="settings-section-title">
            Profile
          </h2>
          {memberSince && (
            <span className="settings-section-hint">
              Member since {memberSince}
            </span>
          )}
        </div>

        <div className="settings-card">
          <div className="profile-identity-row">
            <div className="profile-avatar-frame">
              <UserAvatar
                user={activeUser}
                size={56}
                interactive
                motion="auto"
                overrideConfig={avatarOpen ? avatarDraft : undefined}
                label={`${activeUser.name?.trim() || activeUser.email} profile avatar`}
              />
            </div>
            <div className="profile-identity-copy">
              <div className="profile-identity-name-row">
                <strong>{activeUser.name?.trim() || activeUser.email}</strong>
                {isPro ? (
                  <ProBadge size="md" earlyAdopter={isEarlyAdopter} />
                ) : null}
                <Badge
                  variant="outline"
                  className={
                    activeUser.emailVerifiedAt
                      ? "import-ready-badge"
                      : "import-ext-badge"
                  }
                >
                  {activeUser.emailVerifiedAt ? "Verified" : "Unverified"}
                </Badge>
              </div>
              <div className="profile-identity-meta-row">
                <span className="profile-identity-email">{activeUser.email}</span>
                {billingLoaded ? (
                  <Link
                    href="/settings/billing"
                    className="profile-plan-link"
                  >
                    {isPro
                      ? isEarlyAdopter
                        ? "Founding Pro · Manage plan"
                        : "Pro plan · Manage billing"
                      : "Free plan · Upgrade to Pro"}
                  </Link>
                ) : null}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={avatarOpen ? closeAvatarCustomizer : openAvatarCustomizer}
              aria-expanded={avatarOpen}
              className="profile-avatar-edit-button"
            >
              {avatarOpen ? "Close" : "Change avatar"}
            </Button>
          </div>

          {avatarNotice && !avatarOpen && (
            <p className="import-notice" role="status">
              {avatarNotice}
            </p>
          )}

          {avatarOpen && (
            <AvatarCustomizer
              user={activeUser}
              draft={avatarDraft}
              activePack={avatarPack}
              saving={savingAvatar}
              hasChanges={hasAvatarChanges}
              error={avatarError}
              onChangeDraft={(next) => {
                setAvatarDraft(next);
                setAvatarError(null);
              }}
              onChangePack={setAvatarPack}
              onShuffle={handleShuffleAvatar}
              onReset={handleResetAvatar}
              onSave={() => void handleSaveAvatar()}
              onCancel={closeAvatarCustomizer}
            />
          )}

          <form className="settings-form" onSubmit={handleSaveProfile}>
            <div className="settings-field">
              <label htmlFor="profile-display-name" className="settings-label">
                Display name
              </label>
              <div className="settings-input-row">
                <input
                  id="profile-display-name"
                  type="text"
                  value={nameDraft}
                  onChange={(event) => {
                    setNameDraft(event.target.value);
                    setSaveNotice(null);
                    setSaveError(null);
                  }}
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  placeholder="Add a display name"
                  disabled={savingName}
                  className="settings-input"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingName || !hasNameChanges}
                >
                  {savingName ? "Saving…" : "Save changes"}
                </Button>
              </div>
              <p className="settings-field-hint">
                Shown in the sidebar. Leave blank to display your email instead.
              </p>
            </div>

            {saveError && (
              <p className="import-error" role="alert">
                {saveError}
              </p>
            )}
            {saveNotice && (
              <p className="import-notice" role="status">
                {saveNotice}
              </p>
            )}
          </form>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="profile-library-heading">
        <div className="settings-section-header">
          <h2 id="profile-library-heading" className="settings-section-title">
            Library overview
          </h2>
          <span className="settings-section-hint">
            Organize collections per platform
          </span>
        </div>

        <div className="settings-card">
          {loading && !overview ? (
            <div className="x-import-loading" role="status" aria-live="polite">
              <Loader
                variant="dots"
                size={18}
                speed={1}
                label="Loading library overview…"
              />
              <span>Loading your library stats…</span>
            </div>
          ) : (
            <div className="profile-platform-grid">
              <div className="profile-platform-tile">
                <div className="profile-platform-tile-head">
                  <strong>Instagram</strong>
                  <Link
                    href="/settings/instagram"
                    className="settings-inline-link"
                  >
                    Organize
                  </Link>
                </div>
                <p className="profile-platform-tile-stats">
                  {countFormatter.format(overview?.stats.instagramItems ?? 0)}{" "}
                  saved{" "}
                  {(overview?.stats.instagramItems ?? 0) === 1
                    ? "post"
                    : "posts"}{" "}
                  across{" "}
                  {countFormatter.format(
                    overview?.stats.instagramCollections ?? 0,
                  )}{" "}
                  {(overview?.stats.instagramCollections ?? 0) === 1
                    ? "collection"
                    : "collections"}
                </p>
              </div>

              <div className="profile-platform-tile">
                <div className="profile-platform-tile-head">
                  <strong>
                    X
                    {overview?.stats.xUsername
                      ? ` (@${overview.stats.xUsername})`
                      : ""}
                  </strong>
                  <Link href="/settings/x" className="settings-inline-link">
                    Organize
                  </Link>
                </div>
                <p className="profile-platform-tile-stats">
                  {countFormatter.format(overview?.stats.xItems ?? 0)} saved{" "}
                  {(overview?.stats.xItems ?? 0) === 1
                    ? "bookmark"
                    : "bookmarks"}{" "}
                  across{" "}
                  {countFormatter.format(overview?.stats.xCollections ?? 0)}{" "}
                  {(overview?.stats.xCollections ?? 0) === 1
                    ? "collection"
                    : "collections"}
                </p>
              </div>

              <div className="profile-platform-tile">
                <div className="profile-platform-tile-head">
                  <strong>YouTube</strong>
                  <Link
                    href="/settings/youtube"
                    className="settings-inline-link"
                  >
                    Organize
                  </Link>
                </div>
                <p className="profile-platform-tile-stats">
                  {countFormatter.format(overview?.stats.youtubeItems ?? 0)}{" "}
                  saved{" "}
                  {(overview?.stats.youtubeItems ?? 0) === 1
                    ? "video"
                    : "videos"}{" "}
                  across{" "}
                  {countFormatter.format(
                    overview?.stats.youtubeCollections ?? 0,
                  )}{" "}
                  {(overview?.stats.youtubeCollections ?? 0) === 1
                    ? "playlist"
                    : "playlists"}
                </p>
              </div>

              <div className="profile-platform-tile">
                <div className="profile-platform-tile-head">
                  <strong>Pinterest</strong>
                  <Link
                    href="/settings/pinterest"
                    className="settings-inline-link"
                  >
                    Organize
                  </Link>
                </div>
                <p className="profile-platform-tile-stats">
                  {countFormatter.format(overview?.stats.pinterestItems ?? 0)}{" "}
                  saved{" "}
                  {(overview?.stats.pinterestItems ?? 0) === 1
                    ? "pin"
                    : "pins"}{" "}
                  across{" "}
                  {countFormatter.format(
                    overview?.stats.pinterestCollections ?? 0,
                  )}{" "}
                  {(overview?.stats.pinterestCollections ?? 0) === 1
                    ? "board"
                    : "boards"}
                </p>
              </div>

              <div className="profile-platform-tile">
                <div className="profile-platform-tile-head">
                  <strong>TikTok</strong>
                  <Link
                    href="/settings/tiktok"
                    className="settings-inline-link"
                  >
                    Organize
                  </Link>
                </div>
                <p className="profile-platform-tile-stats">
                  {countFormatter.format(overview?.stats.tiktokItems ?? 0)}{" "}
                  favorite{" "}
                  {(overview?.stats.tiktokItems ?? 0) === 1
                    ? "video"
                    : "videos"}{" "}
                  across{" "}
                  {countFormatter.format(
                    overview?.stats.tiktokCollections ?? 0,
                  )}{" "}
                  {(overview?.stats.tiktokCollections ?? 0) === 1
                    ? "collection"
                    : "collections"}
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="danger-zone-heading">
        <div className="settings-section-header">
          <h2 id="danger-zone-heading" className="settings-section-title is-danger">
            Delete account
          </h2>
          <span className="settings-section-hint">Permanent action</span>
        </div>

        <div className="settings-card settings-danger-card">
          <p className="settings-danger-copy">
            Deleting your account permanently removes your profile, active
            sessions, saved posts, custom collections, import history, and any
            connected X integration tokens. This cannot be undone.
          </p>

          {!deleteExpanded ? (
            <div className="settings-danger-actions">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => {
                  setDeleteExpanded(true);
                  setDeleteError(null);
                }}
              >
                Delete account
              </Button>
            </div>
          ) : (
            <form
              className="settings-danger-form"
              onSubmit={handleDeleteAccount}
            >
              {hasActivePolarSubscription && (
                <p className="billing-delete-notice" role="status">
                  Your active Saves Central Pro web subscription will be
                  canceled automatically when your account is deleted.
                </p>
              )}

              {activeMobileStorePlatform && (
                <div className="billing-delete-warning" role="alert">
                  <strong>
                    Active{" "}
                    {activeMobileStorePlatform === "ios"
                      ? "Apple App Store"
                      : "Google Play"}{" "}
                    subscription
                  </strong>
                  <p>
                    Your Pro subscription is billed via{" "}
                    {activeMobileStorePlatform === "ios"
                      ? "Apple App Store"
                      : "Google Play"}{" "}
                    and will not be canceled automatically. Cancel it in your
                    device&apos;s subscription settings before deleting your
                    account to avoid future charges.
                  </p>
                </div>
              )}

              {hasPassword && (
                <div className="settings-field">
                  <label
                    htmlFor="delete-account-password"
                    className="settings-label"
                  >
                    Current password
                  </label>
                  <PasswordInput
                    id="delete-account-password"
                    autoComplete="current-password"
                    value={deletePassword}
                    onChange={(event) => {
                      setDeletePassword(event.target.value);
                      setDeleteError(null);
                    }}
                    placeholder="Enter your password"
                    disabled={deleting}
                    toggleTargetLabel="current password"
                    className="settings-input"
                  />
                </div>
              )}

              <div className="settings-field">
                <label
                  htmlFor="delete-account-confirm"
                  className="settings-label"
                >
                  Type <code>{DELETE_CONFIRMATION_WORD}</code> to confirm
                </label>
                <input
                  id="delete-account-confirm"
                  type="text"
                  autoComplete="off"
                  value={deleteConfirmation}
                  onChange={(event) => {
                    setDeleteConfirmation(event.target.value);
                    setDeleteError(null);
                  }}
                  placeholder={DELETE_CONFIRMATION_WORD}
                  disabled={deleting}
                  className="settings-input"
                />
              </div>

              {deleteError && (
                <p className="import-error" role="alert">
                  {deleteError}
                </p>
              )}

              <div className="settings-danger-actions">
                <Button
                  type="submit"
                  size="sm"
                  variant="destructive"
                  disabled={!canConfirmDelete}
                >
                  {deleting
                    ? "Deleting account…"
                    : "Permanently delete account"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteExpanded(false);
                    setDeletePassword("");
                    setDeleteConfirmation("");
                    setDeleteError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
