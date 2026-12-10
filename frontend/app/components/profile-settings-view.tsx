"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import {
  deleteAccount,
  getAccountOverview,
  updateAccountProfile,
  type AccountOverview,
} from "../lib/account-api";
import { PasswordInput } from "./password-input";
import { useSettingsUser } from "./settings-shell";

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

function getInitials(name: string | null, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "SC";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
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
  const hasPassword = overview?.hasPassword ?? true;
  const memberSince = formatMemberDate(overview?.user.createdAt ?? null);
  const countFormatter = new Intl.NumberFormat();
  const normalizedDraft = nameDraft.trim();
  const currentSavedName = (activeUser.name ?? "").trim();
  const hasNameChanges = normalizedDraft !== currentSavedName;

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
            <span className="profile-avatar-mark" aria-hidden="true">
              {getInitials(activeUser.name, activeUser.email)}
            </span>
            <div className="profile-identity-copy">
              <div className="profile-identity-name-row">
                <strong>{activeUser.name?.trim() || activeUser.email}</strong>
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
              <span className="profile-identity-email">{activeUser.email}</span>
            </div>
          </div>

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
