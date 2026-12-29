// A small IndexedDB for tests of the website's outbox and local account: one database per name, one store per
// transaction, answers in microtasks, and it can be made to fail or never answer.

export type IdbMode = "ok" | "read-only" | "broken" | "silent";

type Listener = (() => void) | null;

export function fakeIndexedDB() {
  /** database → store → key → value */
  const data = new Map<string, Map<string, Map<string, unknown>>>();
  let mode: IdbMode = "ok";
  let calls = 0;

  const fail = () => new DOMException("the storage is full", "QuotaExceededError");

  const factory = {
    open(name: string) {
      calls++;
      const req = { result: undefined as unknown, error: null as unknown, onupgradeneeded: null as Listener, onsuccess: null as Listener, onerror: null as Listener };
      queueMicrotask(() => {
        if (mode === "silent") return;
        if (mode === "broken") {
          req.error = new DOMException("no storage here", "InvalidStateError");
          return req.onerror?.();
        }
        const fresh = !data.has(name);
        if (fresh) data.set(name, new Map());
        const stores = data.get(name)!;
        req.result = {
          createObjectStore: (store: string) => stores.set(store, new Map()),
          close() {},
          transaction(store: string, access: string) {
            const rows = stores.get(store)!;
            const tx = { error: null as unknown, oncomplete: null as Listener, onerror: null as Listener, onabort: null as Listener, abort: () => (aborted = true), objectStore: () => ops };
            let aborted = false;
            const work: (() => void)[] = [];
            const later = <T>(fn: () => T) => {
              const r = { result: undefined as T | undefined };
              work.push(() => (r.result = fn()));
              return r;
            };
            const ops = {
              getAll: () => later(() => [...rows.values()].map((v) => structuredClone(v))),
              get: (key: string) => later(() => structuredClone(rows.get(key))),
              /** `at`: the key, in a store whose records don't hold their own. */
              put: (v: { key: string }, at?: string) => {
                const copy = structuredClone(v); // throws on what can't be stored, as the real one
                return later(() => void rows.set(at ?? copy.key, copy));
              },
              delete: (key: string) => later(() => void rows.delete(key)),
            };
            queueMicrotask(() => {
              if (aborted || mode === "silent") return;
              if (access === "readwrite" && mode !== "ok") {
                tx.error = fail();
                return tx.onabort?.();
              }
              for (const w of work) w(); // all or none
              tx.oncomplete?.();
            });
            return tx;
          },
        };
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    indexedDB: factory,
    set mode(m: IdbMode) {
      mode = m;
    },
    get calls() {
      return calls;
    },
    /** What the outbox has stored, as it is on the disk. */
    outbox(): Map<string, unknown> {
      if (!data.has("kili-outbox")) data.set("kili-outbox", new Map([["drinks", new Map()]]));
      return data.get("kili-outbox")!.get("drinks")!;
    },
  };
}
