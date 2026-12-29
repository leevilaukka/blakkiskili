// A local account open in two tabs (web/src/lib/local/store.ts): neither loses what the other
// writes, and each hears of the other's changes. The two "tabs" are two copies of the module over
// one fake IndexedDB, one lock manager and Bun's own BroadcastChannel.

import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { newLocalData, type LocalData } from "../web/src/lib/local/core.ts";
import { fakeIndexedDB } from "./support/fakeidb.ts";

interface Store {
  LOCK_WAIT_MS: number;
  loadLocal(): Promise<LocalData | null>;
  saveLocal(d: LocalData): Promise<unknown>;
  createLocal(d: LocalData): Promise<void>;
  clearLocal(): Promise<void>;
  mutate<T>(change: (d: LocalData) => T | Promise<T>): Promise<T>;
  watchTabs(hear: (news: "changed" | "gone") => void): () => void;
}

/** Web Locks as far as the store uses them: one holder at a time, and a wait that can be given up. */
function lockManager() {
  let held: Promise<unknown> = Promise.resolve();
  return {
    request(_name: string, { signal }: { signal: AbortSignal }, work: () => Promise<unknown>) {
      const before = held;
      const turn = Promise.race([before, new Promise((_, no) => signal.addEventListener("abort", () => no(new DOMException("given up", "AbortError"))))]);
      const run = turn.then(work);
      held = Promise.allSettled([before, run]);
      return run;
    },
  };
}

const NAMES = ["indexedDB", "navigator"] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
let one: Store;
let two: Store;

const path = join(import.meta.dir, "../web/src/lib/local/store.ts");
const profile = { name: "n", weight: 80, height: 180, gender: "mies" as const };
/** A drink's worth of change that takes a while, as one that asks the server for a product does. */
const slowly = (name: string) => async (d: LocalData) => {
  await Bun.sleep(5);
  d.profile.name += name;
};

beforeAll(async () => {
  for (const n of NAMES) saved.set(n, Object.getOwnPropertyDescriptor(globalThis, n));
  set("indexedDB", fakeIndexedDB().indexedDB);
  one = await import(`${path}?tab=1`);
  two = await import(`${path}?tab=2`);
});
beforeEach(async () => {
  set("navigator", { locks: lockManager() });
  await one.saveLocal(newLocalData({ ...profile, name: "" } as never, 0));
});
afterAll(() => {
  for (const [n, d] of saved) d ? Object.defineProperty(globalThis, n, d) : delete (globalThis as Record<string, unknown>)[n];
});

describe("a local account in two tabs", () => {
  test("changes at the same moment are all kept", async () => {
    expect(one).not.toBe(two);
    await Promise.all([one.mutate(slowly("a")), two.mutate(slowly("b")), one.mutate(slowly("c")), two.mutate(slowly("d"))]);
    expect([...(await one.loadLocal())!.profile.name].sort().join("")).toBe("abcd");
  });

  test("without the lock one would have been lost: what the lock is for", async () => {
    set("navigator", {});
    await Promise.all([one.mutate(slowly("a")), two.mutate(slowly("b"))]);
    expect((await one.loadLocal())!.profile.name).toHaveLength(1);
  });

  test("a change that fails says why, runs once and lets the next one through", async () => {
    let runs = 0;
    const failing = one.mutate(() => {
      runs++;
      throw new Error("no");
    });
    await expect(failing).rejects.toThrow("no");
    expect(runs).toBe(1);
    await two.mutate(slowly("b"));
    expect((await one.loadLocal())!.profile.name).toBe("b");
  });

  test("an account deleted during another tab's change stays deleted", async () => {
    const change = one.mutate(slowly("a"));
    await Bun.sleep(1);
    await two.clearLocal();
    await change;
    expect(await one.loadLocal()).toBeNull();
    await expect(one.mutate(slowly("b"))).rejects.toThrow("no local account");
  });

  test("a new account is never saved over the one that is here", async () => {
    await one.mutate((d) => void (d.profile.name = "first"));
    const other = newLocalData({ ...profile, name: "second" } as never, 0);
    await expect(two.createLocal(other)).rejects.toMatchObject({ status: 409, code: "local_exists" });
    expect((await one.loadLocal())!.profile.name).toBe("first");
    await one.clearLocal();
    await two.createLocal(other);
    expect((await one.loadLocal())!.profile.name).toBe("second");
  });

  test("a tab stuck with the lock is passed by", async () => {
    jest.useFakeTimers();
    try {
      void one.mutate(() => new Promise(() => {})); // never ends; `one` is of no use after this
      const other = two.mutate((d) => void (d.profile.name = "b"));
      for (let i = 0; i < 50; i++) await Promise.resolve();
      jest.advanceTimersByTime(two.LOCK_WAIT_MS);
      await other;
    } finally {
      jest.useRealTimers();
    }
    expect((await two.loadLocal())!.profile.name).toBe("b");
    one = await import(`${path}?tab=3`);
  });

  test("the other tab hears of a change and of the account going, the tab itself doesn't", async () => {
    const heard: string[] = [];
    const stops = [one.watchTabs((n) => heard.push(`one ${n}`)), two.watchTabs((n) => heard.push(`two ${n}`))];
    await one.mutate((d) => void (d.profile.name = "x"));
    await Bun.sleep(20);
    expect(heard).toEqual(["two changed"]);
    await two.clearLocal();
    await Bun.sleep(20);
    expect(heard).toEqual(["two changed", "one gone"]);
    for (const stop of stops) stop();
    await one.saveLocal(newLocalData(profile as never, 0));
    await two.mutate(() => {});
    await Bun.sleep(20);
    expect(heard).toHaveLength(2);
  });
});
