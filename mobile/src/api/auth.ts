import type { AccountOverview } from "@saves-central/core";
import type {
  AuthUser,
  LoginCredentials,
  MobileAuthResult,
  SignupCredentials,
} from "@/types";
import {
  clearStoredSessionToken,
  savesCentralApi,
  setStoredSessionToken,
} from "./client";

export async function fetchSession(): Promise<AuthUser | null> {
  return savesCentralApi.mobileAuth.getSession();
}

export async function loginWithPassword(
  credentials: LoginCredentials,
): Promise<MobileAuthResult> {
  const result = await savesCentralApi.mobileAuth.login(
    credentials.email,
    credentials.password,
  );
  if (result.token) {
    await setStoredSessionToken(result.token);
  }
  return result;
}

export async function signupWithPassword(
  credentials: SignupCredentials,
): Promise<MobileAuthResult> {
  const result = await savesCentralApi.mobileAuth.signup(credentials);
  if (result.token) {
    await setStoredSessionToken(result.token);
  }
  return result;
}

export async function verifyEmailToken(
  token: string,
): Promise<MobileAuthResult> {
  const result = await savesCentralApi.mobileAuth.verifyEmail(token);
  if (result.token) {
    await setStoredSessionToken(result.token);
  }
  return result;
}

export async function requestPasswordReset(email: string): Promise<void> {
  await savesCentralApi.mobileAuth.forgotPassword(email);
}

export async function resendVerificationEmail(email: string): Promise<void> {
  await savesCentralApi.mobileAuth.resendVerification(email);
}

export async function logoutSession(): Promise<void> {
  try {
    await savesCentralApi.mobileAuth.logout();
  } finally {
    await clearStoredSessionToken();
  }
}

export async function fetchAccountOverview(): Promise<AccountOverview> {
  return savesCentralApi.account.getOverview();
}

export async function updateProfileName(name: string): Promise<AuthUser> {
  return savesCentralApi.account.updateProfile({ name });
}

export async function updateProfileImage(
  image: string | null,
): Promise<AuthUser> {
  return savesCentralApi.account.updateProfile({ image });
}

export async function deleteAccount(password?: string): Promise<void> {
  await savesCentralApi.account.deleteAccount("DELETE", password);
  await clearStoredSessionToken();
}
