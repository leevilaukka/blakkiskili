// The signed-in account's copy in this browser's localStorage (GET /api/offline): what the site
// needs to open, log and estimate without a connection. It has body data, so it goes when the
// person signs out, the session ends or the account is deleted, and after MAX_AGE_MS unused.

import type { DrinkItem, OfflineCopy } from "#shared/api.ts";

const KEY = "kili-offline";
/** As long as an unused session lasts (SESSION_TTL_MS, services/websessions.ts): an older copy's owner is signed out. */
export const MAX_AGE_MS = 30 * 24 * 3600_000;

export function readCopy(now = Date.now()): OfflineCopy | null {
  try {
    const copy = JSON.parse(localStorage.getItem(KEY) ?? "null") as OfflineCopy | null;
    if (!copy) return null;
    if (copy.me?.outboxTag && Array.isArray(copy.drinks) && Array.isArray(copy.model) && now - copy.at < MAX_AGE_MS) return copy;
    forgetCopy();
  } catch {}
  return null;
}

export function saveCopy(copy: OfflineCopy) {
  try {
    localStorage.setItem(KEY, JSON.stringify(copy));
  } catch {} // storage off or full: no copy, as before
}

export function forgetCopy() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}

/** A drink the server just logged goes into the copy at once: the connection may be gone before the next one. */
export function noteLogged(owner: string, drink: DrinkItem) {
  const copy = readCopy();
  if (copy?.me.outboxTag !== owner) return;
  copy.drinks = [...copy.drinks.filter((d) => d.id !== drink.id), drink].sort((a, b) => a.createdAt - b.createdAt);
  if (!copy.last || drink.createdAt >= copy.last.createdAt) copy.last = drink;
  saveCopy(copy);
}
