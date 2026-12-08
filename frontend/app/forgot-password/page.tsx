import { Suspense } from "react";
import { ForgotPasswordForm } from "../components/forgot-password-form";

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
