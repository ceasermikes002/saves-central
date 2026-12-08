import { Suspense } from "react";
import { VerifyEmailView } from "../components/verify-email-view";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <VerifyEmailView />
    </Suspense>
  );
}
