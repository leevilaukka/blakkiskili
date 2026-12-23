// Google Cast (CAST_APP_ID). Our own receiver (routes/cast) runs on the TV and is sent the screen
// link's token over a Cast message by the sender page (routes/cast/send). Both load Google's SDK,
// which only those two paths' Content-Security-Policy allows (src/server/static.ts), so go to the
// sender page with a full page load, never with SvelteKit's router.

import type { Locale } from "#shared/api.ts";
import { api } from "./api.ts";

export const CAST_NAMESPACE = "urn:x-cast:party.blakkiskili.screen";

/** The only message: which screen to show and how. Sent again with the same token, it changes how. */
export interface CastScreenMessage {
  type: "screen";
  token: string;
  /** The TV's language; without it the TV's own (it has no account to take one from). */
  locale?: Locale;
  /** Moving the picture against burn-in: on unless false. */
  oledSaver?: boolean;
}

/** Google casts from Chrome on computers and Android, not from iOS (or Firefox). */
const capable = typeof window !== "undefined" && "chrome" in window && !/iPhone|iPad|iPod|CriOS/.test(navigator.userAgent);

/** Whether to offer casting: it is set up on the server and this browser may manage it. */
export async function canCast(): Promise<boolean> {
  if (!capable) return false;
  return api.config().then((c) => !!c.castAppId, () => false);
}

export const castPage = (token: string) => `/cast/send#t=${token}`;

/** Adds one of Google's SDK scripts (they can't be self-hosted). */
export function loadScript(src: string, onError: () => void, onLoad?: () => void): void {
  const script = document.createElement("script");
  script.src = src;
  script.onerror = onError;
  if (onLoad) script.onload = onLoad;
  document.head.append(script);
}
