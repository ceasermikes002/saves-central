import { Suspense } from "react";
import type { Metadata } from "next";
import { VerifyEmailView } from "../components/verify-email-view";
import { createNoIndexMetadata } from "../lib/seo";

export const metadata: Metadata = createNoIndexMetadata(
  "Verify email",
  "Verify your email address to activate your Saves Central account.",
);

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <VerifyEmailView />
    </Suspense>
  );
}
