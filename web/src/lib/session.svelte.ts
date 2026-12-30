import type { AnnouncementView, Me } from "#shared/api.ts";

/**
 * Who is signed in. `ready` turns true once the first /api/me answer is in. `local`: a local
 * account (no account on the server, data in this browser; #lib/local/), whose calls api.ts
 * answers in the browser.
 */
export const session = $state<{
  me: Me | null;
  ready: boolean;
  offline: boolean;
  /** Opened from this device's copy (#lib/offline/), as the server didn't answer: the layout goes on asking it. */
  unconfirmed: boolean;
  local: boolean;
  /** Inside the bot's Telegram Mini App (#lib/app/miniapp.ts): signed in by Telegram, so no sign-out. */
  miniApp: boolean;
  /** The Mini App's Telegram user has no account: the server holds a sign-up for them (/signup). */
  miniAppSignup: boolean;
  notice: string;
  /** Announcements the account hasn't been served yet; shown as a banner until dismissed. */
  announcements: AnnouncementView[];
}>({
  me: null,
  ready: false,
  offline: false,
  unconfirmed: false,
  local: false,
  miniApp: false,
  miniAppSignup: false,
  /** A one-off message for the top of the page (e.g. data moved online). */
  notice: "",
  announcements: [],
});

/** localStorage: who was signed in here last, "1" or "local" (a local account); nothing about the account. */
export const FRAME_KEY = "kili-frame";

/** An account on the server was signed in to this browser last time: the screens, which don't load the session, ask it before a call that needs one. */
export function signedInBefore(): boolean {
  try {
    return localStorage.getItem(FRAME_KEY) === "1";
  } catch {
    return false;
  }
}

// A page opened while signed out (a group link the bot's /web gave in a group chat) is kept for
// the sign-in page to return to. sessionStorage, so it survives Telegram's sign-in redirect.
const RETURN_KEY = "kili-return";

export function rememberReturn(path: string) {
  try {
    if (path !== "/") sessionStorage.setItem(RETURN_KEY, path);
  } catch {}
}

/** The kept page, once; only a path on this site. */
export function takeReturn(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path && /^\/(?![/\\])/.test(path) ? path : null;
  } catch {
    return null;
  }
}

// The code of the pikakutsu someone is on their way to (routes/liity), while they sign in or up.
const JAM_KEY = "kili-pikakutsu";

export function keepJam(code: string | null) {
  try {
    if (code) sessionStorage.setItem(JAM_KEY, code);
    else sessionStorage.removeItem(JAM_KEY);
  } catch {}
}

export function keptJam(): string | null {
  try {
    return sessionStorage.getItem(JAM_KEY);
  } catch {
    return null;
  }
}
