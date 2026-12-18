// The sign-in method last used in this browser, shown first on /login ("Viimeksi käytetty").
// Kept in this browser's localStorage only, never sent anywhere.
//
// Telegram and passkeys finish on /login, so they are known there. Discord, Google, Microsoft and GitHub
// leave for the provider's page and come back as /login#signedin (or to /signup for a login with
// no account), which doesn't say which one: the choice waits in sessionStorage until then.

import type { LoginProvider } from "../../../shared/api.ts";

const KEY = "kili-last-login";
const PENDING = "kili-login-pending";
const PROVIDERS: readonly LoginProvider[] = ["telegram", "discord", "google", "microsoft", "github", "passkey"];
const isProvider = (v: unknown): v is LoginProvider => PROVIDERS.includes(v as LoginProvider);

export function lastLogin(): LoginProvider | null {
  try {
    const v = localStorage.getItem(KEY);
    return isProvider(v) ? v : null;
  } catch {
    return null;
  }
}

/** Leaving for a provider's page: remembered once the sign-in finishes. */
export function noteLoginStart(p: LoginProvider) {
  try {
    sessionStorage.setItem(PENDING, p);
  } catch {}
}

/**
 * A sign-in (or sign-up) finished. With no method given, the one left waiting by noteLoginStart is
 * taken; `null` (the bot's /web link, which no button stands for) changes nothing.
 */
export function rememberLogin(p?: LoginProvider | null) {
  try {
    const pending = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
    const method = p === undefined ? pending : p;
    if (isProvider(method)) localStorage.setItem(KEY, method);
  } catch {}
}
