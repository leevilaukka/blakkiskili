// Where a local account lives: one record in this browser's IndexedDB. Nothing here is sent
// anywhere; it leaves the device only when the person moves it online (migrate.ts).
//
// Every change reads the record fresh, changes it and writes it back, one change at a time, so two
// open tabs don't overwrite each other's drinks with stale copies: `queue` keeps this tab's changes
// in order and a Web Lock keeps the tabs'. The others hear of a change (`watchTabs`).

import { isLocalData, LocalError, type LocalData } from "./core.ts";

const DB_NAME = "kili-local";
const STORE = "account";
const KEY = "me";

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
    req.onblocked = () => reject(new Error("IndexedDB blocked"));
  }).catch((e) => {
    opening = null;
    throw e;
  }));
}

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB failed"));
      }),
  );
}

/** Whether this browser can keep a local account at all (not in some private modes). */
export async function localStorageWorks(): Promise<boolean> {
  try {
    await db();
    return true;
  } catch {
    return false;
  }
}

/** The local account, or null when there is none. Throws when it can't be read: that isn't "none". */
async function read(): Promise<LocalData | null> {
  const v = await run("readonly", (s) => s.get(KEY));
  return isLocalData(v) ? v : null;
}

/** The local account, or null when there is none (or storage doesn't work here). */
export const loadLocal = (): Promise<LocalData | null> => read().catch(() => null);

export function saveLocal(data: LocalData): Promise<unknown> {
  return run("readwrite", (s) => s.put(data, KEY));
}

/** Saves a new local account, but never over one that is here already ("local_exists"). */
export function createLocal(data: LocalData): Promise<void> {
  return alone(async () => {
    if (await read()) throw new LocalError(409, "local_exists");
    await saveLocal(data);
  });
}

export async function clearLocal(): Promise<void> {
  // under the lock, or a change under way in another tab would write the account back
  await alone(() => run("readwrite", (s) => s.delete(KEY)).then(() => tell("gone"), () => {}));
}

/** A tab holding the lock this long is stuck (frozen by the phone, or its network is): the others go on without it. */
export const LOCK_WAIT_MS = 10_000;

/** Runs `work` while no other tab changes the account; at once where there are no Web Locks. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return work();
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), LOCK_WAIT_MS);
  let started = false;
  try {
    return (await navigator.locks.request("kili-local", { signal: patience.signal }, () => {
      started = true;
      clearTimeout(timer);
      return work();
    })) as T;
  } catch (e) {
    if (started) throw e; // the work's own error
    return work();
  } finally {
    clearTimeout(timer);
  }
}

/** What another tab did to the account: changed it, or took it away (deleted, or moved online). */
export type TabNews = "changed" | "gone";

// One channel per tab: it doesn't hear what it says itself.
let tabs: BroadcastChannel | null = null;
const channel = () => (tabs ??= typeof BroadcastChannel === "function" ? new BroadcastChannel("kili-local") : null);
const tell = (news: TabNews) => channel()?.postMessage(news);

/** Calls `hear` when another tab changes the local account or takes it away; returns how to stop. */
export function watchTabs(hear: (news: TabNews) => void): () => void {
  const c = channel();
  const heard = (e: MessageEvent) => {
    if (e.data === "changed" || e.data === "gone") hear(e.data);
  };
  c?.addEventListener("message", heard);
  return () => c?.removeEventListener("message", heard);
}

let queue: Promise<unknown> = Promise.resolve();

/** One after another in this tab, and alone among the tabs. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(() => alone(work));
  queue = next.catch(() => {});
  return next;
}

/**
 * Changes the stored account with `change` and saves it; changes run one after another. Never wait
 * for the network in it: past LOCK_WAIT_MS the other tabs go on, and one of the changes is lost.
 */
export function mutate<T>(change: (data: LocalData) => T | Promise<T>): Promise<T> {
  return inTurn(async () => {
    const data = await read();
    if (!data) throw new Error("no local account");
    const result = await change(data);
    await saveLocal(data);
    tell("changed");
    return result;
  });
}

/**
 * Takes off the device what `take` removes (it is in an online account now), and the whole record
 * once nothing is left in it. Returns what is still here, or null.
 */
export function takeAway(take: (data: LocalData) => void): Promise<LocalData | null> {
  return inTurn(async () => {
    const data = await read();
    if (!data) return null;
    take(data);
    if (data.drinks.length || data.favorites.length || data.mixes?.length) {
      await saveLocal(data);
      return data;
    }
    await run("readwrite", (s) => s.delete(KEY));
    return null;
  });
}

/** The account went online from this tab: the others start over, signed in, even if something stayed here. */
export const tellGone = () => tell("gone");

/**
 * Asks the browser not to clear this site's storage when space runs low. Browsers decide by
 * themselves (an installed app usually gets it); the answer only changes what Settings says.
 */
export async function askToPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
