"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useResendVerification } from "../hooks/use-resend-verification";
import { resolveSafeNextPath, verifyEmailToken } from "../lib/auth-api";
import { AuthLayout } from "./auth-layout";

type ResolvedVerification =
  | { token: string; status: "verified"; email: string; signedIn: boolean }
  | { token: string; status: "error"; message: string };

type VerificationState =
  | { status: "verifying" }
  | { status: "verified"; email: string; signedIn: boolean }
  | { status: "error"; message: string }
  | { status: "missing" };

export function VerifyEmailView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const nextPath = resolveSafeNextPath(searchParams.get("next"));

  const [resolved, setResolved] = useState<ResolvedVerification | null>(null);
  const [resendEmail, setResendEmail] = useState("");
  const resendInputRef = useRef<HTMLInputElement>(null);
  const resend = useResendVerification();

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;
    let redirectTimer: number | undefined;

    verifyEmailToken(token)
      .then((result) => {
        if (cancelled) return;
        setResolved({
          token,
          status: "verified",
          email: result.user.email,
          signedIn: result.signedIn,
        });

        if (result.signedIn) {
          redirectTimer = window.setTimeout(() => {
            router.replace(nextPath);
            router.refresh();
          }, 900);
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        setResolved({
          token,
          status: "error",
          message:
            caught instanceof Error
              ? caught.message
              : "This verification link is invalid or has expired. Request a new link below.",
        });
      });

    return () => {
      cancelled = true;
      if (redirectTimer !== undefined) {
        window.clearTimeout(redirectTimer);
      }
    };
  }, [token, nextPath, router]);

  const state: VerificationState = !token
    ? { status: "missing" }
    : resolved && resolved.token === token
      ? resolved
      : { status: "verifying" };

  async function handleResendSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await resend.send(resendEmail);
    if (!ok && (!resendEmail.trim() || !resendEmail.includes("@"))) {
      resendInputRef.current?.focus();
    }
  }

  const loginHref =
    nextPath !== "/library"
      ? `/login?next=${encodeURIComponent(nextPath)}`
      : "/login";

  return (
    <AuthLayout
      navActionHref={loginHref}
      navActionLabel="Sign in"
      mediaTitle="Confirm your address to unlock your private archive."
      headingId="verify-email-heading"
    >
      {state.status === "verifying" ? (
        <div className="auth-verify-panel" role="status" aria-live="polite">
          <div className="auth-card-head">
            <p className="section-label">Verify email</p>
            <h1 id="verify-email-heading" className="auth-title">
              Verifying your email…
            </h1>
            <p className="auth-subtitle">
              Confirming your link and preparing your account.
            </p>
          </div>
          <div className="auth-verify-status-row">
            <span className="auth-spinner" aria-hidden="true" />
            <span>Checking verification token…</span>
          </div>
        </div>
      ) : null}

      {state.status === "verified" ? (
        <div className="auth-verify-panel" role="status" aria-live="polite">
          <div className="auth-card-head">
            <p className="section-label">Email verified</p>
            <h1 id="verify-email-heading" className="auth-title">
              Your account is ready
            </h1>
            <p className="auth-subtitle">
              <span className="auth-email-highlight" translate="no">
                {state.email}
              </span>{" "}
              is confirmed.{" "}
              {state.signedIn
                ? "Taking you to your library now…"
                : "Sign in to open your library."}
            </p>
          </div>

          <div className="auth-verify-actions">
            <Link
              href={state.signedIn ? nextPath : loginHref}
              className="landing-btn-primary auth-submit"
            >
              {state.signedIn ? "Open your library" : "Sign in"}
            </Link>
          </div>
        </div>
      ) : null}

      {state.status === "error" || state.status === "missing" ? (
        <div className="auth-verify-panel">
          <div className="auth-card-head">
            <p className="section-label">Verify email</p>
            <h1 id="verify-email-heading" className="auth-title">
              {state.status === "missing"
                ? "Request a verification link"
                : "Verification link expired"}
            </h1>
            <p className="auth-subtitle">
              {state.status === "missing"
                ? "Enter your account email and we will send a fresh verification link."
                : "Verification links expire after 1 hour and can only be used once."}
            </p>
          </div>

          {state.status === "error" ? (
            <div className="auth-error" role="alert">
              {state.message}
            </div>
          ) : null}

          <form className="auth-form" onSubmit={handleResendSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="verify-resend-email" className="auth-label">
                Email
              </label>
              <input
                ref={resendInputRef}
                id="verify-resend-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={resendEmail}
                onChange={(event) => setResendEmail(event.target.value)}
                placeholder="you@example.com"
                disabled={resend.sending}
                className="auth-input"
              />
            </div>

            {resend.statusMessage ? (
              <div className="auth-notice" role="status" aria-live="polite">
                {resend.statusMessage}
              </div>
            ) : null}

            {resend.errorMessage ? (
              <div className="auth-error" role="alert">
                {resend.errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={resend.sending || resend.cooldownSeconds > 0}
              className="landing-btn-primary auth-submit auth-tabular"
            >
              {resend.sending
                ? "Sending…"
                : resend.cooldownSeconds > 0
                  ? `Resend in ${resend.cooldownSeconds}s`
                  : "Send new verification link"}
            </button>
          </form>

          <p className="auth-switch">
            Ready to try again?{" "}
            <Link href={loginHref} className="auth-switch-link">
              Back to sign in
            </Link>
          </p>
        </div>
      ) : null}
    </AuthLayout>
  );
}
