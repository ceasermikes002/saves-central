export type { AuthUser, MobileAuthResult } from "@saves-central/core";

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface SignupCredentials {
  name?: string;
  email: string;
  password: string;
}
