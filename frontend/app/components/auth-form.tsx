"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { loginWithPassword, signupWithPassword } from "../lib/auth-api";
import { resolveSafeNextPath } from "../lib/auth-redirect";

interface AuthFormProps {
  mode: "login" | "signup";
}

const subscribeToHydration = () => () => {};
const getHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = resolveSafeNextPath(searchParams.get("next"));
  const isSignup = mode === "signup";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasHydrated = useSyncExternalStore(
    subscribeToHydration,
    getHydrationSnapshot,
    getServerHydrationSnapshot,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (isSignup && password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        await signupWithPassword({
          email: trimmedEmail,
          password,
          name: name.trim() || undefined,
        });
      } else {
        await loginWithPassword({
          email: trimmedEmail,
          password,
        });
      }
      router.replace(nextPath);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Something went wrong. Please try again.",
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

  return (
    <div className="auth-page">
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <Link
            href="/"
            className="landing-brand"
            aria-label="Saves Central home"
            data-slot="brand-link"
          >
            <span className="brand-mark" aria-hidden="true">
              <Image
                src="/logo/saves-central-logo.png"
                alt=""
                width={64}
                height={64}
                loading="eager"
                fetchPriority="high"
                className="brand-mark-image"
              />
            </span>
            <span className="brand-name" translate="no">
              Saves&nbsp;Central
            </span>
          </Link>

          <nav className="landing-nav-actions" aria-label="Authentication">
            <Link
              href={alternateHref}
              data-slot="button"
              data-variant="ghost"
              className="landing-nav-link"
            >
              {isSignup ? "Sign in" : "Create account"}
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" className="auth-main" tabIndex={-1}>
        <div className="auth-shell">
          <aside className="auth-media" aria-label="Saves Central introduction">
            <div className="auth-media-stage">
              <object
                className="auth-media-illustration"
                data="/sign-up-illustration.svg"
                type="image/svg+xml"
                aria-hidden="true"
                tabIndex={-1}
              />
            </div>
            <div className="auth-media-copy">
              <p className="auth-media-kicker">
                <span>Your saved corner of the internet</span>
              </p>
              <p className="auth-media-title">
                {isSignup
                  ? "Collect what matters. Keep it yours."
                  : "Welcome back to everything you saved."}
              </p>
            </div>
          </aside>

          <section className="auth-card" aria-labelledby="auth-heading">
          <div className="auth-card-head">
            <p className="section-label">
              {isSignup ? "Get started" : "Sign in"}
            </p>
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
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  disabled={submitting}
                  className="auth-input"
                />
              </div>

              <div className="auth-field">
                <label htmlFor="auth-password" className="auth-label">
                  Password
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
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
                  {error}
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
          </section>
        </div>
      </main>
    </div>
  );
}
