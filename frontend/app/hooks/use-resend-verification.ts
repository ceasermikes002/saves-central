"use client";

import { resendVerificationEmail } from "../lib/auth-api";
import {
  useAuthEmailAction,
  type AuthEmailActionState,
} from "./use-auth-email-action";

export type UseResendVerificationState = AuthEmailActionState;

export function useResendVerification(
  initialCooldownSeconds = 0,
): UseResendVerificationState {
  return useAuthEmailAction({
    action: resendVerificationEmail,
    invalidEmailMessage:
      "Enter a valid email address to resend the verification link.",
    fallbackErrorMessage:
      "Could not send a verification email. Try again shortly.",
    initialCooldownSeconds,
  });
}
