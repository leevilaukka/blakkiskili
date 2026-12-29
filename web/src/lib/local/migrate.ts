// Moving a local account online: after signing in (or signing up) on the server, the device's
// drinks, favourites and mixed drinks are sent to that account in batches, and each leaves the device
// only once the server has said it is in the account. The server skips what it already has, so a move
// cut short (a lost connection) is simply done again.
//
// "Siirrä verkkoon" in Settings sets a flag and goes to the sign-in page; whichever way the person
// signs in, the page that ends the sign-in calls finishMove(). The flag is in sessionStorage so it
// survives the redirect to Google, Microsoft or Telegram and back, but not a closed tab.

import { fill, intlLocale, T } from "../i18n.svelte.ts";
import { api } from "../api.ts";
import { me as localMe, type LocalData, type StoredDrink, type StoredFavorite, type StoredMix } from "./core.ts";
import { loadLocal, takeAway, tellGone } from "./store.ts";
import { session } from "../session.svelte.ts";

const FLAG = "kili-move-local";
/** The server's batch limit (LOCAL_IMPORT_BATCH in src/server/api/account.ts). */
const BATCH = 500;

export function setMoving(on: boolean) {
  try {
    if (on) sessionStorage.setItem(FLAG, "1");
    else sessionStorage.removeItem(FLAG);
  } catch {}
}

export function isMoving(): boolean {
  try {
    return sessionStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

/** How many of each. */
export interface Counts {
  drinks: number;
  favorites: number;
  mixes: number;
}

/** What went to the account, and what it didn't take, which is still on the device. */
export interface MoveResult {
  moved: Counts;
  kept: Counts;
}

// An item as it was sent: one changed since (in another tab) is another, and still to be sent.
const drinkKey = (d: StoredDrink) => `d ${d.id} ${d.createdAt} ${d.alcoholMg} ${d.description}`;
const favoriteKey = (f: StoredFavorite) => `f ${f.id}`;
const mixKey = (m: StoredMix) => `m ${m.id} ${JSON.stringify([m.name, m.parts])}`;

/**
 * Sends the local account's data to the signed-in account. After each batch only what the server
 * says it has leaves the device; what another tab logs meanwhile goes in the next round, and what
 * the account doesn't take stays here.
 */
export async function moveToAccount(): Promise<MoveResult> {
  // an account with nothing in it goes at once
  let data = await takeAway(() => {});
  session.local = false; // from here on api calls go to the server account
  const moved: Counts = { drinks: 0, favorites: 0, mixes: 0 };
  const refused = new Set<string>();
  while (data) {
    const drinks = data.drinks.filter((d) => !refused.has(drinkKey(d))).slice(0, BATCH);
    const favorites = data.favorites.filter((f) => !refused.has(favoriteKey(f)));
    const mixes = (data.mixes ?? []).filter((m) => !refused.has(mixKey(m)));
    if (!drinks.length && !favorites.length && !mixes.length) break;
    const r = await api.localImport({
      drinks: drinks.map(({ id: _id, ...d }) => d),
      favorites: favorites.map(({ id: _id, createdAt: _c, ...f }) => f),
      mixes: mixes.map(({ name, parts }) => ({ name, parts })),
      first: !data.partlyMoved,
    });
    const taken = new Set<string>();
    const sort = <T>(sent: T[], key: (item: T) => string, no: number[]) =>
      sent.forEach((item, i) => (no.includes(i) ? refused : taken).add(key(item)));
    sort(drinks, drinkKey, r.refused.drinks);
    sort(favorites, favoriteKey, r.refused.favorites);
    sort(mixes, mixKey, r.refused.mixes);
    data = await takeAway((d) => {
      if (taken.size) d.partlyMoved = true;
      d.drinks = d.drinks.filter((x) => !taken.has(drinkKey(x)));
      d.favorites = d.favorites.filter((x) => !taken.has(favoriteKey(x)));
      if (d.mixes) d.mixes = d.mixes.filter((x) => !taken.has(mixKey(x)));
    });
    moved.drinks += drinks.length - r.refused.drinks.length;
    moved.favorites += favorites.length - r.refused.favorites.length;
    moved.mixes += mixes.length - r.refused.mixes.length;
  }
  setMoving(false);
  tellGone();
  return { moved, kept: data ? countsOf(data) : { drinks: 0, favorites: 0, mixes: 0 } };
}

/**
 * Called where a sign-in or sign-up ends: finishes a move the person asked for. A sentence for the
 * page, or null; to someone who didn't ask, it says if this device has drinks of its own.
 */
export async function finishMove(): Promise<string | null> {
  if (isMoving()) return movedText(await moveToAccount());
  const data = await loadLocal();
  return data?.drinks.length ? T.parts.left_here(data.drinks.length) : null;
}

/** The profile of the device's local account, to fill in the sign-up form when moving. */
export async function localProfile() {
  const d = await loadLocal();
  return d ? localMe(d) : null;
}

export const countsOf = (d: LocalData): Counts => ({ drinks: d.drinks.length, favorites: d.favorites.length, mixes: d.mixes?.length ?? 0 });

/** "2 juomaa, 1 suosikki ja 3 drinkkiä": the drinks always unless `drinks` is 0 and there is something else. */
export function things({ drinks, favorites, mixes }: Counts): string {
  const list = [favorites && T.parts.n_favorites(favorites), mixes && T.parts.n_mixes(mixes)].filter((x): x is string => !!x);
  if (drinks || !list.length) list.unshift(T.parts.n_drinks(drinks));
  return new Intl.ListFormat(intlLocale()).format(list);
}

/** The notice after a move: what went to the account, and what stayed on the device and why. */
export function movedText({ moved, kept }: MoveResult): string {
  const some = moved.drinks || moved.favorites || moved.mixes;
  const full = { ...kept, drinks: 0 };
  return [
    some ? fill(T.parts.moved, { things: things(moved) }) : kept.drinks || kept.favorites || kept.mixes ? "" : T.parts.moved_nothing,
    kept.drinks ? fill(T.parts.kept_drinks, { things: T.parts.n_drinks(kept.drinks) }) : "",
    full.favorites || full.mixes ? fill(T.parts.kept_full, { things: things(full) }) : "",
  ]
    .filter(Boolean)
    .join(" ");
}
