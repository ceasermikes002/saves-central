import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthForm } from "../components/auth-form";
import { createNoIndexMetadata } from "../lib/seo";

export const metadata: Metadata = createNoIndexMetadata(
  "Create account",
  "Create your private Saves Central account to sync X bookmarks and import Instagram saves.",
  { follow: true },
);

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <AuthForm mode="signup" />
    </Suspense>
  );
}
