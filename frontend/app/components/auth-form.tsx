"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useResendVerification } from "../hooks/use-resend-verification";
import {
  isEmailNotVerifiedError,
  loginWithPassword,
  signupWithPassword,
} from "../lib/auth-api";
import { resolveSafeNextPath } from "../lib/auth-redirect";
import { AuthLayout } from "./auth-layout";
import { PasswordInput } from "./password-input";

interface AuthFormProps {
  mode: "login" | "signup";
}

const subscribeToHydration = () => () => {};
const getHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

function formatResendLabel(
  sending: boolean,
  cooldownSeconds: number,
  idleLabel = "Resend verification email",
): string {
  if (sending) return "Sending…";
  if (cooldownSeconds > 0) return `Resend in ${cooldownSeconds}s`;
  return idleLabel;
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = resolveSafeNextPath(searchParams.get("next"));
  const isSignup = mode === "signup";
  const passwordJustReset = !isSignup && searchParams.get("reset") === "1";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<
    string | null
  >(null);
  const [unverifiedLoginEmail, setUnverifiedLoginEmail] = useState<
    string | null
  >(null);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const resend = useResendVerification();

  const hasHydrated = useSyncExternalStore(
    subscribeToHydration,
    getHydrationSnapshot,
    getServerHydrationSnapshot,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setUnverifiedLoginEmail(null);
    resend.reset();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      emailInputRef.current?.focus();
      return;
    }
    if (isSignup && password.length < 8) {
      setError("Password must be at least 8 characters long.");
      passwordInputRef.current?.focus();
      return;
    }
    if (!password) {
      setError("Enter your password.");
      passwordInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        const result = await signupWithPassword({
          email: trimmedEmail,
          password,
          name: name.trim() || undefined,
        });
        if (result.requiresVerification) {
          setPendingVerificationEmail(result.user.email);
          setPassword("");
          setSubmitting(false);
          resend.startCooldown();
          return;
        }
      } else {
        await loginWithPassword({
          email: trimmedEmail,
          password,
        });
      }
      router.replace(nextPath);
      router.refresh();
    } catch (caught) {
      if (!isSignup && isEmailNotVerifiedError(caught)) {
        setUnverifiedLoginEmail(trimmedEmail);
      }
      setError(
        caught instanceof Error
          ? caught.message
          : "Something went wrong. Try again.",
      );
      setSubmitting(false);
    }
  }

  const alternateHref =
    nextPath !== "/library"
      ? `${isSignup ? "/login" : "/signup"}?next=${encodeURIComponent(nextPath)}`
      : isSignup
        ? "/login"
        : "/signup";

  const forgotPasswordHref =
    nextPath !== "/library"
      ? `/forgot-password?next=${encodeURIComponent(nextPath)}`
      : "/forgot-password";

  const mediaTitle = isSignup
    ? "Collect what matters. Keep it yours."
    : "Welcome back to everything you saved.";

  if (pendingVerificationEmail) {
    return (
      <AuthLayout
        navActionHref={alternateHref}
        navActionLabel="Sign in"
        mediaTitle={mediaTitle}
        headingId="verify-pending-heading"
      >
        <div className="auth-card-head">
          <p className="section-label">Verify email</p>
          <h1 id="verify-pending-heading" className="auth-title">
            Check your inbox
          </h1>
          <p className="auth-subtitle">
            We sent a verification link to{" "}
            <span className="auth-email-highlight" translate="no">
              {pendingVerificationEmail}
            </span>
            . Open the link within 1 hour to confirm your account and sign in.
          </p>
        </div>

        <div className="auth-verify-panel">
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

          <div className="auth-verify-actions">
            <button
              type="button"
              onClick={() => void resend.send(pendingVerificationEmail)}
              disabled={resend.sending || resend.cooldownSeconds > 0}
              className="landing-btn-primary auth-submit auth-tabular"
            >
              {formatResendLabel(resend.sending, resend.cooldownSeconds)}
            </button>

            <button
              type="button"
              onClick={() => {
                setPendingVerificationEmail(null);
                resend.reset();
              }}
              className="auth-secondary-btn"
            >
              Use a different email
            </button>
          </div>
        </div>

        <p className="auth-switch">
          Already verified?{" "}
          <Link href={alternateHref} className="auth-switch-link">
            Sign in
          </Link>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      navActionHref={alternateHref}
      navActionLabel={isSignup ? "Sign in" : "Create account"}
      mediaTitle={mediaTitle}
      headingId="auth-heading"
    >
      <div className="auth-card-head">
        <p className="section-label">{isSignup ? "Get started" : "Sign in"}</p>
        <h1 id="auth-heading" className="auth-title">
          {isSignup ? "Create your account" : "Sign in to your library"}
        </h1>
        <p className="auth-subtitle">
          {isSignup
            ? "Keep your imported posts and collections private to your account."
            : "Enter your email and password to browse and organize your saves."}
        </p>
      </div>

      {hasHydrated ? (
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {!isSignup && passwordJustReset ? (
            <div className="auth-notice" role="status" aria-live="polite">
              Your password has been updated. Sign in with your new password.
            </div>
          ) : null}

          {isSignup ? (
            <div className="auth-field">
              <label htmlFor="auth-name" className="auth-label">
                Name <span className="auth-optional">(optional)</span>
              </label>
              <input
                id="auth-name"
                name="name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Alex"
                disabled={submitting}
                className="auth-input"
              />
            </div>
          ) : null}

          <div className="auth-field">
            <label htmlFor="auth-email" className="auth-label">
              Email
            </label>
            <input
              ref={emailInputRef}
              id="auth-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (unverifiedLoginEmail) {
                  setUnverifiedLoginEmail(null);
                  resend.reset();
                }
              }}
              placeholder="you@example.com"
              disabled={submitting}
              className="auth-input"
            />
          </div>

          <div className="auth-field">
            <div className="auth-label-row">
              <label htmlFor="auth-password" className="auth-label">
                Password
              </label>
              {!isSignup ? (
                <Link href={forgotPasswordHref} className="auth-label-link">
                  Forgot password?
                </Link>
              ) : null}
            </div>
            <PasswordInput
              ref={passwordInputRef}
              id="auth-password"
              name="password"
              autoComplete={isSignup ? "new-password" : "current-password"}
              required
              minLength={isSignup ? 8 : undefined}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={isSignup ? "At least 8 characters" : "••••••••"}
              disabled={submitting}
              className="auth-input"
            />
          </div>

          {error ? (
            <div className="auth-error" role="alert">
              <p className="auth-error-text">{error}</p>
              {unverifiedLoginEmail ? (
                <div className="auth-error-recovery">
                  <button
                    type="button"
                    onClick={() => void resend.send(unverifiedLoginEmail)}
                    disabled={resend.sending || resend.cooldownSeconds > 0}
                    className="auth-inline-btn auth-tabular"
                  >
                    {formatResendLabel(resend.sending, resend.cooldownSeconds)}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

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
            disabled={submitting}
            className="landing-btn-primary auth-submit"
          >
            {submitting
              ? isSignup
                ? "Creating account…"
                : "Signing in…"
              : isSignup
                ? "Create account"
                : "Sign in"}
          </button>
        </form>
      ) : (
        <div
          className={`auth-form-placeholder${isSignup ? " is-signup" : ""}`}
          aria-hidden="true"
        />
      )}

      <p className="auth-switch">
        {isSignup ? "Already have an account?" : "New to Saves Central?"}{" "}
        <Link href={alternateHref} className="auth-switch-link">
          {isSignup ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </AuthLayout>
  );
}
