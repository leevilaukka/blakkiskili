// The offline outbox's storage (#lib/outbox.svelte.ts): drinks that couldn't be sent, in this
// browser's IndexedDB until they are. Used by the page and by the service worker (Background Sync),
// so nothing here may touch `window`.

import type { QueuedDrink, QueuedItem } from "./outbox-core.ts";

export type { QueuedDrink, QueuedItem };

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
export async function queued(): Promise<QueuedItem[]> {
  const all = await run("readonly", (s) => s.getAll() as IDBRequest<QueuedItem[]>);
  return all.sort((a, b) => a.request.at - b.request.at);
}

export const enqueue = (item: QueuedItem) => run("readwrite", (s) => s.put(item)).then(() => undefined);

/** Puts `item` in the place of the one under `key`, both or neither. */
export const replace = (key: string, item: QueuedItem) =>
  run("readwrite", (s) => {
    s.delete(key);
    return s.put(item);
  }).then(() => undefined);

export const dequeue = (key: string) => run("readwrite", (s) => s.delete(key)).then(() => undefined);

export const clearQueue = () => run("readwrite", (s) => s.clear()).then(() => undefined);
