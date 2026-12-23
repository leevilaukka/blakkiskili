// Google Cast (CAST_APP_ID). Our own receiver (routes/cast) runs on the TV and is sent the screen
// link's token over a Cast message by the sender page (routes/cast/send). Both load Google's SDK,
// which only those two paths' Content-Security-Policy allows (src/server/static.ts), so go to the
// sender page with a full page load, never with SvelteKit's router.

import type { Locale } from "#shared/api.ts";
import { api } from "./api.ts";

export const CAST_NAMESPACE = "urn:x-cast:party.blakkiskili.screen";

/** How the TV shows the screen. */
export interface CastOptions {
  /** The TV's language; without it the TV's own (it has no account to take one from). */
  locale?: Locale;
  /** Moving the picture against burn-in: on unless false. */
  oledSaver?: boolean;
}

/**
 * Sender to TV: show this screen; change how the one showing is shown; or say how it is shown now
 * (a sender page opened again, `token` being the screen it would cast, if any).
 */
export type CastMessage = ({ type: "screen"; token: string } & CastOptions) | ({ type: "options" } & CastOptions) | { type: "ask"; token?: string };

/** TV to sender, the answer to "ask": never the token, only whether the asker's is the one showing. */
export interface CastState extends Required<CastOptions> {
  type: "state";
  same: boolean;
}

// A cast started in this browser, so the header shows its button (CastButton.svelte): only when, only in localStorage. Google's SDK, which knows whether it is still
// on, runs on the sender page alone, so that page forgets it once it finds no cast.
const LIVE_KEY = "kili-cast";
const LIVE_MS = 24 * 60 * 60_000;

export function castLive(): boolean {
  try {
    const age = Date.now() - Number(localStorage.getItem(LIVE_KEY) ?? 0);
    return age >= 0 && age < LIVE_MS;
  } catch {
    return false;
  }
}

export function noteCast(on: boolean): void {
  try {
    if (on) localStorage.setItem(LIVE_KEY, String(Date.now()));
    else localStorage.removeItem(LIVE_KEY);
  } catch {
    // storage off: no link back
  }
}

/** Google casts from Chrome on computers and Android, not from iOS (or Firefox). */
const capable = typeof window !== "undefined" && "chrome" in window && !/iPhone|iPad|iPod|CriOS/.test(navigator.userAgent);

/** Whether to offer casting: it is set up on the server and this browser may manage it. */
export async function canCast(): Promise<boolean> {
  if (!capable) return false;
  return api.config().then((c) => !!c.castAppId, () => false);
}

/** The sender page without a screen to send: the controls of the cast that is on. */
export const CAST_CONTROLS = "/cast/send";
export const castPage = (token: string) => `${CAST_CONTROLS}#t=${token}`;

/** Adds one of Google's SDK scripts (they can't be self-hosted). */
export function loadScript(src: string, onError: () => void, onLoad?: () => void): void {
  const script = document.createElement("script");
  script.src = src;
  script.onerror = onError;
  if (onLoad) script.onload = onLoad;
  document.head.append(script);
}
