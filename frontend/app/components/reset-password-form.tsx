"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  isInvalidTokenError,
  resetPasswordWithToken,
  resolveSafeNextPath,
} from "../lib/auth-api";
import { AuthLayout } from "./auth-layout";
import { PasswordInput } from "./password-input";

export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const nextPath = resolveSafeNextPath(searchParams.get("next"));

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [completed, setCompleted] = useState(false);

  const passwordInputRef = useRef<HTMLInputElement>(null);
  const confirmInputRef = useRef<HTMLInputElement>(null);

  const loginAfterResetHref =
    nextPath !== "/library"
      ? `/login?reset=1&next=${encodeURIComponent(nextPath)}`
      : "/login?reset=1";
  const loginHref =
    nextPath !== "/library"
      ? `/login?next=${encodeURIComponent(nextPath)}`
      : "/login";
  const forgotHref =
    nextPath !== "/library"
      ? `/forgot-password?next=${encodeURIComponent(nextPath)}`
      : "/forgot-password";

  useEffect(() => {
    if (!completed) return;
    const timer = window.setTimeout(() => {
      router.replace(loginAfterResetHref);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [completed, loginAfterResetHref, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setTokenExpired(false);

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      passwordInputRef.current?.focus();
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      confirmInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await resetPasswordWithToken({ token, password });
      setPassword("");
      setConfirmPassword("");
      setCompleted(true);
    } catch (caught) {
      if (isInvalidTokenError(caught)) {
        setTokenExpired(true);
      }
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not reset your password. Try again.",
      );
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      navActionHref={loginHref}
      navActionLabel="Sign in"
      mediaTitle="Choose a fresh password to protect your archive."
      headingId="reset-password-heading"
    >
      {!token ? (
        <div className="auth-verify-panel">
          <div className="auth-card-head">
            <p className="section-label">Password reset</p>
            <h1 id="reset-password-heading" className="auth-title">
              Reset link incomplete
            </h1>
            <p className="auth-subtitle">
              This page requires a valid reset token from your email. Request a
              new password reset link to continue.
            </p>
          </div>

          <div className="auth-verify-actions">
            <Link href={forgotHref} className="landing-btn-primary auth-submit">
              Request a new reset link
            </Link>
          </div>

          <p className="auth-switch">
            Remembered your password?{" "}
            <Link href={loginHref} className="auth-switch-link">
              Back to sign in
            </Link>
          </p>
        </div>
      ) : completed ? (
        <div className="auth-verify-panel" role="status" aria-live="polite">
          <div className="auth-card-head">
            <p className="section-label">Password updated</p>
            <h1 id="reset-password-heading" className="auth-title">
              Your password has changed
            </h1>
            <p className="auth-subtitle">
              All previous sessions were signed out for security. Taking you to
              sign in now…
            </p>
          </div>

          <div className="auth-verify-actions">
            <Link
              href={loginAfterResetHref}
              className="landing-btn-primary auth-submit"
            >
              Sign in with new password
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="auth-card-head">
            <p className="section-label">Password reset</p>
            <h1 id="reset-password-heading" className="auth-title">
              Choose a new password
            </h1>
            <p className="auth-subtitle">
              Enter a password of at least 8 characters. Updating your password
              signs out existing sessions.
            </p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="reset-password" className="auth-label">
                New password
              </label>
              <PasswordInput
                ref={passwordInputRef}
                id="reset-password"
                name="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
                disabled={submitting}
                toggleTargetLabel="new password"
                className="auth-input"
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reset-password-confirm" className="auth-label">
                Confirm new password
              </label>
              <PasswordInput
                ref={confirmInputRef}
                id="reset-password-confirm"
                name="confirmPassword"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Re-enter your new password"
                disabled={submitting}
                toggleTargetLabel="confirm password"
                className="auth-input"
              />
            </div>

            {error ? (
              <div className="auth-error" role="alert">
                <p className="auth-error-text">{error}</p>
                {tokenExpired ? (
                  <div className="auth-error-recovery">
                    <Link href={forgotHref} className="auth-inline-btn">
                      Request a new reset link
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="landing-btn-primary auth-submit"
            >
              {submitting ? "Updating password…" : "Update password"}
            </button>
          </form>

          <p className="auth-switch">
            Need a new link?{" "}
            <Link href={forgotHref} className="auth-switch-link">
              Request password reset
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
