import { Suspense } from "react";
import { AuthForm } from "../components/auth-form";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-page" aria-busy="true" />}>
      <AuthForm mode="login" />
    </Suspense>
  );
}
