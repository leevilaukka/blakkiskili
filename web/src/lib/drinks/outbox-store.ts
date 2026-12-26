// The offline outbox's storage (#lib/drinks/outbox.svelte.ts): drinks on their way to the server, in this
// browser's IndexedDB until they are there. Used by the page and by the service worker (Background
// Sync), so nothing here may touch `window`.
//
// A browser's storage can be full, switched off (some private windows) or never answer at all
// (WebKit has had such bugs), so every call has a time limit, and what can't be written waits in
// memory: gone with the page, but not with the first failure. test/outboxstore.test.ts.

import { isQueued, type QueuedDrink, type QueuedItem } from "./outbox-core.ts";

export type { QueuedDrink, QueuedItem };

const DB = "kili-outbox";
const STORE = "drinks";
/** A call to the storage takes milliseconds; past this it won't answer. */
export const STORAGE_MS = 5_000;

/** What IndexedDB didn't take, by key. */
const memory = new Map<string, QueuedItem>();

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    let over = false;
    const end = (settle: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      settle();
      db?.close();
    };
    const limit = setTimeout(() => {
      end(() => reject(new DOMException("no answer from the storage", "TimeoutError")));
      try {
        tx?.abort(); // or a write given up on could still happen
      } catch {}
    }, STORAGE_MS);
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "key" });
    open.onerror = () => end(() => reject(open.error));
    open.onsuccess = () => {
      db = open.result;
      if (over) return db.close();
      try {
        tx = db.transaction(STORE, mode);
        const req = work(tx.objectStore(STORE));
        tx.oncomplete = () => end(() => resolve(req.result));
        tx.onerror = tx.onabort = () => end(() => reject(tx!.error));
      } catch (e) {
        end(() => reject(e));
      }
    };
  });
}

/**
 * Everything waiting, oldest tap first (the order they were drunk in). An entry this can't send
 * (cut short, or from some other version) is thrown away: it would break every pass. A drink whose
 * undoing waits too is left out: the server is told not to log it.
 */
export async function queued(): Promise<QueuedItem[]> {
  let stored: unknown[] = [];
  try {
    stored = await run("readonly", (s) => s.getAll() as IDBRequest<unknown[]>);
  } catch (e) {
    if (!memory.size) throw e;
  }
  for (const v of stored) if (!isQueued(v)) await run("readwrite", (s) => s.delete((v as { key: IDBValidKey }).key)).catch(() => {});
  const all = new Map<string, QueuedItem>([...stored.filter(isQueued).map((v) => [v.key, v] as const), ...memory]);
  for (const v of [...all.values()]) if (v.undo !== undefined) all.delete(v.undo);
  return [...all.values()].sort((a, b) => a.request.at - b.request.at);
}

/** Never fails: what the storage doesn't take waits in memory. */
export async function enqueue(item: QueuedItem): Promise<void> {
  try {
    await run("readwrite", (s) => s.put(item));
  } catch {
    memory.set(item.key, item);
  }
}

/** Puts `item` in the place of the one under `key`, both or neither. Never fails, as enqueue. */
export async function replace(key: string, item: QueuedItem): Promise<void> {
  memory.delete(key);
  try {
    await run("readwrite", (s) => {
      s.delete(key);
      return s.put(item);
    });
  } catch {
    memory.set(item.key, item);
  }
}

export async function dequeue(key: string): Promise<void> {
  const inMemory = memory.delete(key);
  await run("readwrite", (s) => s.delete(key)).catch((e) => {
    if (!inMemory) throw e;
  });
}

/** Drops what waits for one account (it signed out here, or was deleted); another's stay for it. */
export async function clearQueue(owner: string): Promise<void> {
  for (const [key, item] of memory) if (item.owner === owner) memory.delete(key);
  const stored = await run("readonly", (s) => s.getAll() as IDBRequest<{ key: string; owner?: unknown }[]>);
  for (const item of stored) if (item?.owner === owner) await dequeue(item.key);
}
