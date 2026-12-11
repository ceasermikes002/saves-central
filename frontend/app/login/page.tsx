import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthForm } from "../components/auth-form";
import { createNoIndexMetadata } from "../lib/seo";

export const metadata: Metadata = createNoIndexMetadata(
  "Sign in",
  "Sign in to your private Saves Central library.",
  { follow: true },
);

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <AuthForm mode="login" />
    </Suspense>
  );
}
