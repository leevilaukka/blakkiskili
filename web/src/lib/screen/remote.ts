// The event screen's (routes/screen) side of being controlled from the group's page
// (ScreenRemote.svelte): which of the picks it hasn't followed yet. No Svelte, so bun tests it.

import type { ScreenLook, ScreenRemote } from "#shared/api.ts";

/**
 * The picks newer than `since`, and the time to give next. Each acts as a press of the screen's own
 * button, once: a button pressed on the screen afterwards holds, also after a reload.
 */
export function newPicks(remote: ScreenRemote, since: number): { look: Partial<ScreenLook>; since: number } {
  const look: Partial<ScreenLook> = {};
  let last = since;
  for (const [key, pick] of Object.entries(remote)) {
    if (pick.at <= since) continue;
    Object.assign(look, { [key]: pick.value });
    last = Math.max(last, pick.at);
  }
  return { look, since: last };
}

// The last pick this browser's screen followed, and of which link: only in localStorage.
const KEY = "kili-screen-remote";

/** From storage: 0 (follow every pick) for a link not shown here last. */
export function parseSince(raw: string | null, ref: string): number {
  const [of, at] = (raw ?? "").split(":");
  return of === ref && Number(at) > 0 ? Number(at) : 0;
}

export function followedUntil(ref: string): number {
  try {
    return parseSince(localStorage.getItem(KEY), ref);
  } catch {
    return 0;
  }
}

export function noteFollowed(ref: string, at: number): void {
  try {
    localStorage.setItem(KEY, `${ref}:${at}`);
  } catch {
    // storage off: a reload follows them all again
  }
}
