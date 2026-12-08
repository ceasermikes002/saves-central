"use client";

import { useCallback, useEffect, useState } from "react";
import { AuthApiError, type AuthEmailActionResult } from "../lib/auth-api";

const DEFAULT_COOLDOWN_SECONDS = 60;

export interface UseAuthEmailActionOptions {
  action: (email: string) => Promise<AuthEmailActionResult>;
  invalidEmailMessage: string;
  fallbackErrorMessage: string;
  initialCooldownSeconds?: number;
}

export interface AuthEmailActionState {
  sending: boolean;
  cooldownSeconds: number;
  statusMessage: string | null;
  errorMessage: string | null;
  send: (email: string) => Promise<boolean>;
  startCooldown: (seconds?: number) => void;
  reset: () => void;
}

/**
 * Shared controller for email-dispatched auth actions (verification resend, password reset)
 * handling validation, server-aligned cooldown countdowns, and accessible status/error feedback.
 */
export function useAuthEmailAction({
  action,
  invalidEmailMessage,
  fallbackErrorMessage,
  initialCooldownSeconds = 0,
}: UseAuthEmailActionOptions): AuthEmailActionState {
  const [sending, setSending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(initialCooldownSeconds);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  const send = useCallback(
    async (email: string): Promise<boolean> => {
      const trimmed = email.trim();
      if (!trimmed || !trimmed.includes("@")) {
        setErrorMessage(invalidEmailMessage);
        setStatusMessage(null);
        return false;
      }

      setSending(true);
      setErrorMessage(null);
      setStatusMessage(null);

      try {
        const result = await action(trimmed);
        setStatusMessage(result.message);
        setCooldownSeconds(DEFAULT_COOLDOWN_SECONDS);
        return true;
      } catch (caught) {
        if (caught instanceof AuthApiError && caught.retryAfterSeconds) {
          setCooldownSeconds(caught.retryAfterSeconds);
        }
        setErrorMessage(
          caught instanceof Error ? caught.message : fallbackErrorMessage,
        );
        return false;
      } finally {
        setSending(false);
      }
    },
    [action, invalidEmailMessage, fallbackErrorMessage],
  );

  const startCooldown = useCallback((seconds = DEFAULT_COOLDOWN_SECONDS) => {
    setCooldownSeconds(Math.max(0, Math.ceil(seconds)));
  }, []);

  const reset = useCallback(() => {
    setSending(false);
    setCooldownSeconds(0);
    setStatusMessage(null);
    setErrorMessage(null);
  }, []);

  return {
    sending,
    cooldownSeconds,
    statusMessage,
    errorMessage,
    send,
    startCooldown,
    reset,
  };
}
