import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { AccountOverview } from "@saves-central/core";
import {
  USE_PREVIEW_DATA,
  deleteAccount as apiDeleteAccount,
  fetchAccountOverview,
  fetchSession,
  getStoredSessionToken,
  loginWithPassword,
  logoutSession,
  onUnauthorized,
  signupWithPassword,
  updateProfileImage,
  updateProfileName,
} from "@/api";
import type { AuthUser, LoginCredentials, SignupCredentials } from "@/types";
import { PREVIEW_USER } from "./preview-data";

export interface SignupResult {
  requiresVerification: boolean;
  email: string;
}

const PREVIEW_OVERVIEW: AccountOverview = {
  user: PREVIEW_USER,
  hasPassword: true,
  stats: {
    instagramItems: 1,
    instagramCollections: 2,
    xItems: 2,
    xCollections: 2,
    youtubeItems: 1,
    youtubeCollections: 1,
    pinterestItems: 2,
    pinterestCollections: 1,
    tiktokItems: 0,
    tiktokCollections: 0,
    xConnected: true,
    xUsername: "chima_dev",
  },
  platformAccounts: [],
};

interface AuthContextValue {
  user: AuthUser | null;
  accountOverview: AccountOverview | null;
  hydrated: boolean;
  isPreviewMode: boolean;
  refreshSession: () => Promise<void>;
  signIn: (credentials: LoginCredentials) => Promise<void>;
  signUp: (credentials: SignupCredentials) => Promise<SignupResult>;
  signOut: () => Promise<void>;
  updateName: (name: string) => Promise<void>;
  updateAvatar: (image: string | null) => Promise<void>;
  deleteUserAccount: (password?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(
    USE_PREVIEW_DATA ? PREVIEW_USER : null,
  );
  const [accountOverview, setAccountOverview] =
    useState<AccountOverview | null>(
      USE_PREVIEW_DATA ? PREVIEW_OVERVIEW : null,
    );
  const [hydrated, setHydrated] = useState(USE_PREVIEW_DATA);

  const loadAccountOverview = useCallback(async () => {
    if (USE_PREVIEW_DATA) return;
    try {
      const overview = await fetchAccountOverview();
      setAccountOverview(overview);
      setUser(overview.user);
    } catch {
      // Non-fatal: session user remains available even if overview stats fail.
    }
  }, []);

  const refreshSession = useCallback(async () => {
    if (USE_PREVIEW_DATA) {
      setUser(PREVIEW_USER);
      setAccountOverview(PREVIEW_OVERVIEW);
      return;
    }
    const token = await getStoredSessionToken();
    if (!token) {
      setUser(null);
      setAccountOverview(null);
      return;
    }
    const sessionUser = await fetchSession();
    setUser(sessionUser);
    if (sessionUser) {
      await loadAccountOverview();
    }
  }, [loadAccountOverview]);

  useEffect(() => {
    if (USE_PREVIEW_DATA) return;

    let active = true;
    async function bootstrapSession() {
      try {
        const token = await getStoredSessionToken();
        if (!token) {
          if (active) {
            setUser(null);
            setAccountOverview(null);
          }
          return;
        }
        const sessionUser = await fetchSession();
        if (active) {
          setUser(sessionUser);
          if (sessionUser) {
            fetchAccountOverview()
              .then((overview) => {
                if (active) setAccountOverview(overview);
              })
              .catch(() => {});
          }
        }
      } catch {
        if (active) {
          setUser(null);
          setAccountOverview(null);
        }
      } finally {
        if (active) setHydrated(true);
      }
    }

    bootstrapSession();
    const unsubscribe = onUnauthorized(() => {
      setUser(null);
      setAccountOverview(null);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signIn = useCallback(
    async (credentials: LoginCredentials) => {
      if (USE_PREVIEW_DATA) {
        const nextUser: AuthUser = {
          ...PREVIEW_USER,
          email: credentials.email.trim().toLowerCase(),
        };
        setUser(nextUser);
        setAccountOverview({ ...PREVIEW_OVERVIEW, user: nextUser });
        return;
      }
      const result = await loginWithPassword(credentials);
      setUser(result.user);
      await loadAccountOverview();
    },
    [loadAccountOverview],
  );

  const signUp = useCallback(
    async (credentials: SignupCredentials): Promise<SignupResult> => {
      if (USE_PREVIEW_DATA) {
        const email = credentials.email.trim().toLowerCase();
        const nextUser: AuthUser = {
          ...PREVIEW_USER,
          email,
          name: credentials.name?.trim() || PREVIEW_USER.name,
        };
        setUser(nextUser);
        setAccountOverview({ ...PREVIEW_OVERVIEW, user: nextUser });
        return { requiresVerification: false, email };
      }
      const result = await signupWithPassword(credentials);
      if (!result.requiresVerification) {
        setUser(result.user);
        await loadAccountOverview();
      }
      return {
        requiresVerification: Boolean(result.requiresVerification),
        email: result.user.email,
      };
    },
    [loadAccountOverview],
  );

  const signOut = useCallback(async () => {
    if (!USE_PREVIEW_DATA) {
      await logoutSession();
    }
    setUser(null);
    setAccountOverview(null);
  }, []);

  const updateName = useCallback(async (name: string) => {
    const trimmed = name.trim();
    if (USE_PREVIEW_DATA) {
      setUser((current) => (current ? { ...current, name: trimmed } : current));
      setAccountOverview((current) =>
        current
          ? { ...current, user: { ...current.user, name: trimmed } }
          : current,
      );
      return;
    }
    const updated = await updateProfileName(trimmed);
    setUser(updated);
    setAccountOverview((current) =>
      current ? { ...current, user: updated } : current,
    );
  }, []);

  const updateAvatar = useCallback(async (image: string | null) => {
    if (USE_PREVIEW_DATA) {
      setUser((current) => (current ? { ...current, image } : current));
      setAccountOverview((current) =>
        current ? { ...current, user: { ...current.user, image } } : current,
      );
      return;
    }
    const updated = await updateProfileImage(image);
    setUser(updated);
    setAccountOverview((current) =>
      current ? { ...current, user: updated } : current,
    );
  }, []);

  const deleteUserAccount = useCallback(async (password?: string) => {
    if (!USE_PREVIEW_DATA) {
      await apiDeleteAccount(password);
    }
    setUser(null);
    setAccountOverview(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accountOverview,
      hydrated,
      isPreviewMode: USE_PREVIEW_DATA,
      refreshSession,
      signIn,
      signUp,
      signOut,
      updateName,
      updateAvatar,
      deleteUserAccount,
    }),
    [
      user,
      accountOverview,
      hydrated,
      refreshSession,
      signIn,
      signUp,
      signOut,
      updateName,
      updateAvatar,
      deleteUserAccount,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
