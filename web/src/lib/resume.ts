// The installed app reopening where it was left, as a phone's own apps do. iOS soon ends a home
// screen app put in the background (Android too, short of memory), and the next start opens the
// manifest's start_url, /. So while the app is hidden it notes its page, and a start at / soon after
// goes back there, with / under it so Back still goes home.
//
// Only a start at / itself: a shortcut (/log), something shared (/share), a CSV file (/settings)
// or a notification's page is where the person meant to go. Only in the installed app (a browser
// tab keeps its own place), never for the pages that are not the app's (sign-in, screens, the
// Activity), and only for a while: the next evening starts at home.

import { standalone } from "./install.svelte.ts";
import { type Noted, RESUME_KEY as KEY, resumePath } from "./resume-core.ts";

/** Notes the app's page as it goes into the background (the layout, on `visibilitychange`). */
export function notePage(path: string): void {
  if (!standalone()) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() } satisfies Noted));
  } catch {
    // storage full or off: the app just starts at home
  }
}

/** Once, as the app starts signed in: the page to go back to, if any. */
export function pageToResume(): string | null {
  if (!standalone()) return null;
  let noted: unknown = null;
  try {
    noted = JSON.parse(localStorage.getItem(KEY) ?? "null");
    localStorage.removeItem(KEY);
  } catch {
    return null;
  }
  return resumePath(noted, location.pathname + location.search + location.hash, Date.now());
}

/**
 * Asks the browser to keep this site's storage when space runs low: the outbox's waiting drinks
 * and a local account's data are in IndexedDB. Chromium decides by itself (it keeps an installed
 * app's), iOS keeps a home screen app's anyway; Firefox would ask with a prompt, so not there.
 */
export async function keepStorage(): Promise<void> {
  if (!standalone() || !navigator.storage?.persist || /Firefox\//.test(navigator.userAgent)) return;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // not granted: nothing changes
  }
}
