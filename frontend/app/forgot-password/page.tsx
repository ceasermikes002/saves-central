import { Suspense } from "react";
import type { Metadata } from "next";
import { ForgotPasswordForm } from "../components/forgot-password-form";
import { createNoIndexMetadata } from "../lib/seo";

export const metadata: Metadata = createNoIndexMetadata(
  "Reset password",
  "Request a password reset link for your Saves Central account.",
);

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
