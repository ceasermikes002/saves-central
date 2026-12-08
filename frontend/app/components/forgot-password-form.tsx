"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuthEmailAction } from "../hooks/use-auth-email-action";
import { requestPasswordReset, resolveSafeNextPath } from "../lib/auth-api";
import { AuthLayout } from "./auth-layout";

export function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const nextPath = resolveSafeNextPath(searchParams.get("next"));
  const initialEmail = searchParams.get("email")?.trim() ?? "";

  const [email, setEmail] = useState(initialEmail);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);

  const resetRequest = useAuthEmailAction({
    action: requestPasswordReset,
    invalidEmailMessage: "Enter a valid email address.",
    fallbackErrorMessage:
      "Could not send a password reset email. Try again shortly.",
  });

  const loginHref =
    nextPath !== "/library"
      ? `/login?next=${encodeURIComponent(nextPath)}`
      : "/login";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    const ok = await resetRequest.send(trimmed);
    if (ok) {
      setSubmittedEmail(trimmed);
    } else if (!trimmed || !trimmed.includes("@")) {
      emailInputRef.current?.focus();
    }
  }

  return (
    <AuthLayout
      navActionHref={loginHref}
      navActionLabel="Sign in"
      mediaTitle="Get back into your saved archive safely."
      headingId="forgot-password-heading"
    >
      {submittedEmail ? (
        <div className="auth-verify-panel">
          <div className="auth-card-head">
            <p className="section-label">Password reset</p>
            <h1 id="forgot-password-heading" className="auth-title">
              Check your inbox
            </h1>
            <p className="auth-subtitle">
              If an account exists for{" "}
              <span className="auth-email-highlight" translate="no">
                {submittedEmail}
              </span>
              , we sent a password reset link that expires in 1 hour.
            </p>
          </div>

          {resetRequest.statusMessage ? (
            <div className="auth-notice" role="status" aria-live="polite">
              {resetRequest.statusMessage}
            </div>
          ) : null}

          {resetRequest.errorMessage ? (
            <div className="auth-error" role="alert">
              {resetRequest.errorMessage}
            </div>
          ) : null}

          <div className="auth-verify-actions">
            <button
              type="button"
              onClick={() => void resetRequest.send(submittedEmail)}
              disabled={resetRequest.sending || resetRequest.cooldownSeconds > 0}
              className="landing-btn-primary auth-submit auth-tabular"
            >
              {resetRequest.sending
                ? "Sending…"
                : resetRequest.cooldownSeconds > 0
                  ? `Resend in ${resetRequest.cooldownSeconds}s`
                  : "Resend reset link"}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubmittedEmail(null);
                resetRequest.reset();
              }}
              className="auth-secondary-btn"
            >
              Use a different email
            </button>
          </div>

          <p className="auth-switch">
            Remembered your password?{" "}
            <Link href={loginHref} className="auth-switch-link">
              Back to sign in
            </Link>
          </p>
        </div>
      ) : (
        <>
          <div className="auth-card-head">
            <p className="section-label">Password reset</p>
            <h1 id="forgot-password-heading" className="auth-title">
              Reset your password
            </h1>
            <p className="auth-subtitle">
              Enter your account email and we will send a single-use link to
              choose a new password.
            </p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="forgot-email" className="auth-label">
                Email
              </label>
              <input
                ref={emailInputRef}
                id="forgot-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                disabled={resetRequest.sending}
                className="auth-input"
              />
            </div>

            {resetRequest.errorMessage ? (
              <div className="auth-error" role="alert">
                {resetRequest.errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={resetRequest.sending || resetRequest.cooldownSeconds > 0}
              className="landing-btn-primary auth-submit auth-tabular"
            >
              {resetRequest.sending
                ? "Sending…"
                : resetRequest.cooldownSeconds > 0
                  ? `Try again in ${resetRequest.cooldownSeconds}s`
                  : "Send reset link"}
            </button>
          </form>

          <p className="auth-switch">
            Remembered your password?{" "}
            <Link href={loginHref} className="auth-switch-link">
              Back to sign in
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
