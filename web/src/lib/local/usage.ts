// How many browsers use the site without an account: each says so once a day ("used"), with nothing
// about whose it is. The date it last did is kept here and never sent.

import { api } from "../api.ts";

const KEY = "kili-local-counted";
/** Today's date where the server counts its days. */
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki" }).format(Date.now());

function count() {
  if (document.visibilityState !== "visible") return;
  const day = today();
  try {
    if (localStorage.getItem(KEY) === day) return;
    localStorage.setItem(KEY, day);
  } catch {
    return; // can't remember it: not counted, rather than on every page load
  }
  api.countLocal("used").catch(() => {
    // offline: tried again when the page is next seen
    try {
      localStorage.removeItem(KEY);
    } catch {}
  });
}

/** Counts today's use now, and the next days' as the page is seen again. Returns how to stop. */
export function countUse(): () => void {
  count();
  document.addEventListener("visibilitychange", count);
  return () => document.removeEventListener("visibilitychange", count);
}
