// The offline outbox's storage (#lib/outbox.svelte.ts): drinks that couldn't be sent, in this
// browser's IndexedDB until they are. Used by the page and by the service worker (Background Sync),
// so nothing here may touch `window`.

import type { LogDrinkRequest } from "../../../shared/api.ts";

export interface QueuedDrink {
  /** The request's own key too (LogDrinkRequest.key): sending it again logs nothing new. */
  key: string;
  /** Me.outboxTag of the account it was logged for: only sent while that account is signed in. */
  owner: string;
  /** With `at` (when it was tapped) and `key`. */
  request: LogDrinkRequest & { at: number; key: string };
  /** What the note and the waiting notice call it. */
  label: string;
}

const DB = "kili-outbox";
const STORE = "drinks";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Everything waiting, oldest tap first (the order they were drunk in, which "repeat" depends on). */
export async function queued(): Promise<QueuedDrink[]> {
  const all = await run("readonly", (s) => s.getAll() as IDBRequest<QueuedDrink[]>);
  return all.sort((a, b) => a.request.at - b.request.at);
}

export const enqueue = (drink: QueuedDrink) => run("readwrite", (s) => s.put(drink)).then(() => undefined);

export const dequeue = (key: string) => run("readwrite", (s) => s.delete(key)).then(() => undefined);

export const clearQueue = () => run("readwrite", (s) => s.clear()).then(() => undefined);
