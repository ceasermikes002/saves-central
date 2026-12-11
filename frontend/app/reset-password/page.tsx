import { Suspense } from "react";
import type { Metadata } from "next";
import { ResetPasswordForm } from "../components/reset-password-form";
import { createNoIndexMetadata } from "../lib/seo";

export const metadata: Metadata = createNoIndexMetadata(
  "Choose a new password",
  "Choose a new password for your Saves Central account.",
);

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
