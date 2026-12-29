// Google Cast (CAST_APP_ID). Our own receiver (routes/cast) runs on the TV and is sent the screen
// link's token over a Cast message by the sender page (routes/cast/send). Both load Google's SDK,
// which only those two paths' Content-Security-Policy allows (src/server/static.ts), so go to the
// sender page with a full page load, never with SvelteKit's router.

import { api } from "../api.ts";
import type { Accent } from "../ui/accents.ts";
import { type CastOptions, type CastTheme, parseChoices } from "./cast-core.ts";

export const CAST_NAMESPACE = "urn:x-cast:party.blakkiskili.screen";

// A cast started in this browser, so the header shows its button (CastButton.svelte): only when,
// only in localStorage. Google's SDK, which knows whether it is still on, runs on the sender page
// alone, so that page forgets it once it finds no cast.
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

// How the TV was last chosen to show a screen, for the next cast: only in localStorage.
const CHOICES_KEY = "kili-cast-look";

export function savedChoices(): ReturnType<typeof parseChoices> {
  try {
    return parseChoices(localStorage.getItem(CHOICES_KEY));
  } catch {
    return parseChoices(null);
  }
}

export function saveChoices(choices: CastOptions): void {
  try {
    localStorage.setItem(CHOICES_KEY, JSON.stringify(choices));
  } catch {
    // storage full or off: the next cast starts from the defaults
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
/**
 * `once`: the link was made for this cast and ends with it (the group page), so it can't be cast
 * again. `qr`: it was made to show a pikakutsu's QR code, so that switch is on for this cast.
 * `accent`, `theme`: as chosen on the screen it is cast from.
 */
export const castPage = (token: string, { once = false, qr = false, accent, theme }: { once?: boolean; qr?: boolean; accent?: Accent; theme?: CastTheme } = {}) => `${CAST_CONTROLS}#t=${token}${once ? "&once=1" : ""}${qr ? "&qr=1" : ""}${accent ? `&color=${accent}` : ""}${theme ? `&theme=${theme}` : ""}`;

/**
 * Tells the server the cast of `token` is over, which ends the link if casting made it (the server
 * knows; it leaves any other alone). `keepalive`: the TV says so as its page goes away.
 */
export function endCast(token: string): void {
  void fetch("/api/screen", { method: "DELETE", credentials: "omit", keepalive: true, headers: { authorization: `Bearer ${token}`, "x-kili": "1" } }).catch(() => {
    // the server ends it by itself once no TV has followed it for a while
  });
}

/** Adds one of Google's SDK scripts (they can't be self-hosted). */
export function loadScript(src: string, onError: () => void, onLoad?: () => void): void {
  const script = document.createElement("script");
  script.src = src;
  script.onerror = onError;
  if (onLoad) script.onload = onLoad;
  document.head.append(script);
}
