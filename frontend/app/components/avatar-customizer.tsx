"use client";

import Avatar, { type AvatarId, type AvatarPack, type PaletteName } from "@winkfold/avatars";
import { Button } from "@/components/ui/button";
import {
  AVATAR_PACKS,
  AVATAR_PALETTES,
  AVATAR_SHAPES,
  DEFAULT_AVATAR_SHAPE,
  getAvatarsForPack,
  getUserAvatarSeed,
  resolveActiveAvatarMeta,
  serializeWinkfoldAvatarConfig,
  type WinkfoldAvatarConfig,
} from "../lib/avatar";
import type { AuthUser } from "../lib/auth-api";

interface AvatarCustomizerProps {
  user: Pick<AuthUser, "email" | "name" | "image">;
  draft: WinkfoldAvatarConfig;
  activePack: AvatarPack;
  saving: boolean;
  hasChanges: boolean;
  error: string | null;
  onChangeDraft: (next: WinkfoldAvatarConfig) => void;
  onChangePack: (pack: AvatarPack) => void;
  onShuffle: () => void;
  onReset: () => void;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * Interactive Winkfold avatar picker allowing users to choose a pack, character,
 * color palette, and frame shape, or shuffle/reset to their deterministic default.
 */
export function AvatarCustomizer({
  user,
  draft,
  activePack,
  saving,
  hasChanges,
  error,
  onChangeDraft,
  onChangePack,
  onShuffle,
  onReset,
  onSave,
  onCancel,
}: AvatarCustomizerProps) {
  const seed = getUserAvatarSeed(user);
  const packAvatars = getAvatarsForPack(activePack);
  const activeMeta = resolveActiveAvatarMeta(user, draft);
  const activeShape = draft.shape ?? DEFAULT_AVATAR_SHAPE;
  const activePalette: PaletteName | "default" = draft.colors ?? "default";
  const isAtImplicitDefault = serializeWinkfoldAvatarConfig(draft) === null;

  return (
    <div className="avatar-customizer" aria-label="Customize profile avatar">
      <div className="avatar-customizer-header">
        <div className="avatar-customizer-heading">
          <span className="settings-label">Choose an avatar</span>
          <span className="avatar-customizer-active-name">
            {activeMeta.characterName}
          </span>
        </div>
        <div className="avatar-customizer-quick-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={onShuffle}
          >
            Shuffle
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving || isAtImplicitDefault}
            onClick={onReset}
          >
            Reset default
          </Button>
        </div>
      </div>

      <div
        className="avatar-pack-tabs"
        role="tablist"
        aria-label="Avatar style packs"
      >
        {AVATAR_PACKS.map((pack) => {
          const isActive = pack.id === activePack;
          return (
            <button
              key={pack.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={saving}
              onClick={() => onChangePack(pack.id)}
              className={`avatar-pill-button${isActive ? " is-active" : ""}`}
            >
              {pack.label}
            </button>
          );
        })}
      </div>

      <div
        className="avatar-picker-grid"
        role="listbox"
        aria-label={`${AVATAR_PACKS.find((p) => p.id === activePack)?.label ?? activePack} avatars`}
      >
        {packAvatars.map((item) => {
          const isSelected = activeMeta.avatarId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              aria-label={item.name}
              title={item.name}
              disabled={saving}
              onClick={() =>
                onChangeDraft({
                  ...draft,
                  variant: undefined,
                  avatar: item.id as AvatarId,
                })
              }
              className={`avatar-picker-tile${isSelected ? " is-selected" : ""}`}
            >
              <Avatar
                name={seed}
                avatar={item.id as AvatarId}
                colors={draft.colors}
                shape={activeShape}
                size={42}
                motion="hover"
                interactive={false}
              />
            </button>
          );
        })}
      </div>

      <div className="avatar-customizer-controls">
        <div className="avatar-control-group">
          <span className="settings-label">Palette</span>
          <div className="avatar-palette-list" role="radiogroup" aria-label="Avatar color palette">
            {AVATAR_PALETTES.map((palette) => {
              const isActive = activePalette === palette.id;
              return (
                <button
                  key={palette.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  disabled={saving}
                  onClick={() =>
                    onChangeDraft({
                      ...draft,
                      colors: palette.id === "default" ? undefined : palette.id,
                    })
                  }
                  className={`avatar-palette-chip${isActive ? " is-active" : ""}`}
                >
                  <span className="avatar-palette-swatches" aria-hidden="true">
                    {palette.swatches.slice(0, 3).map((hex) => (
                      <span
                        key={hex}
                        className="avatar-palette-dot"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                  <span>{palette.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="avatar-control-group">
          <span className="settings-label">Shape</span>
          <div className="avatar-shape-list" role="radiogroup" aria-label="Avatar frame shape">
            {AVATAR_SHAPES.map((shapeOption) => {
              const isActive = activeShape === shapeOption.id;
              return (
                <button
                  key={shapeOption.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  disabled={saving}
                  onClick={() =>
                    onChangeDraft({
                      ...draft,
                      shape: shapeOption.id,
                    })
                  }
                  className={`avatar-pill-button${isActive ? " is-active" : ""}`}
                >
                  {shapeOption.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {error && (
        <p className="import-error" role="alert">
          {error}
        </p>
      )}

      <div className="avatar-customizer-footer">
        <span className="settings-field-hint">
          Hover or click your preview avatar above to see it react.
        </span>
        <div className="avatar-customizer-actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !hasChanges}
            onClick={onSave}
          >
            {saving ? "Saving…" : "Save avatar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
