"use client";

import { useState, type ComponentPropsWithRef } from "react";

export interface PasswordInputProps
  extends Omit<ComponentPropsWithRef<"input">, "type"> {
  /** Optional label suffix for screen readers when multiple password fields share a form (e.g. "new password"). */
  toggleTargetLabel?: string;
}

function EyeIcon({ visible }: { visible: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {visible ? (
        <>
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="m2 2 20 20" />
        </>
      ) : (
        <>
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </svg>
  );
}

/**
 * Password input with an accessible visibility toggle button.
 *
 * Forwards `ref` directly to the underlying `<input>` so forms can still focus
 * the field on validation errors without wrapper coupling.
 */
export function PasswordInput({
  className,
  disabled,
  toggleTargetLabel = "password",
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  const toggleLabel = visible
    ? `Hide ${toggleTargetLabel}`
    : `Show ${toggleTargetLabel}`;

  return (
    <div className="password-input-wrap">
      <input
        {...props}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={
          className ? `password-input-field ${className}` : "password-input-field"
        }
      />
      <button
        type="button"
        data-slot="toggle"
        className="password-toggle-btn"
        onClick={() => setVisible((current) => !current)}
        disabled={disabled}
        aria-label={toggleLabel}
        aria-pressed={visible}
        title={toggleLabel}
      >
        <EyeIcon visible={visible} />
      </button>
    </div>
  );
}
