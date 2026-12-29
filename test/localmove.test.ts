// Moving a local account online (web/src/lib/local/migrate.ts) against the real server: nothing
// leaves the device before the account has it. Each test but the first is a way drinks were lost
// when the device's copy was simply deleted at the end (found 2026-12-29).
//
// Needs web/node_modules (`cd web && bun install`); skipped without, and CI installs it first.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { addDrink, newLocalData, type LocalData } from "../web/src/lib/local/core.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";
import { fakeIndexedDB } from "./support/fakeidb.ts";
import { hasSvelte, LIB, useSvelteModules } from "./support/sveltemodules.ts";

const ORIGIN = "https://kili.test";
const NAMES = ["window", "localStorage", "sessionStorage", "indexedDB", "navigator", "fetch"] as const;

// The modules' own types need the DOM's, which the bot's type check doesn't have.
interface Counts {
  drinks: number;
  favorites: number;
  mixes: number;
}
interface Move {
  setMoving(on: boolean): void;
  moveToAccount(): Promise<{ moved: Counts; kept: Counts }>;
  finishMove(): Promise<string | null>;
}
interface Store {
  loadLocal(): Promise<LocalData | null>;
  saveLocal(d: LocalData): Promise<unknown>;
  clearLocal(): Promise<void>;
  mutate<T>(change: (d: LocalData) => T): Promise<T>;
}
type Serving = { description: string; alcoholMg: number; kcal: number | null; productId: string | null };
type LocalApi = (serving: () => Promise<Serving>) => { log(r: { kind: "product"; productId: string; serving: string }): Promise<unknown> };

const beer = { alcoholMg: 13000, description: "Olut", productId: null, kcal: 140 };
const NONE = { drinks: 0, favorites: 0, mixes: 0 };

describe.skipIf(!hasSvelte)("moving a local account online", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  let move: Move;
  let store: Store;
  let otherTab: Store;
  let localApi: LocalApi;
  let w: ReturnType<typeof setup>;
  let app: ReturnType<typeof serveTestApp>;
  let account: string;
  /** Runs as a request arrives; it may throw, as a lost connection does. */
  let onRequest: (n: number) => unknown;
  let requests: number;
  let realFetch: typeof fetch;

  beforeAll(async () => {
    for (const n of NAMES) saved.set(n, Object.getOwnPropertyDescriptor(globalThis, n));
    realFetch = globalThis.fetch;
    const storage = () => {
      const m = new Map<string, string>();
      return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    };
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    // one holder at a time
    let held: Promise<unknown> = Promise.resolve();
    const locks = {
      request(_name: string, _options: unknown, work: () => Promise<unknown>) {
        const turn = held.then(work);
        held = turn.catch(() => {});
        return turn;
      },
    };
    set("window", new EventTarget());
    set("localStorage", storage());
    set("sessionStorage", storage());
    set("indexedDB", fakeIndexedDB().indexedDB);
    set("navigator", { locks });
    set("fetch", async (path: string, init: RequestInit = {}) => {
      await onRequest(++requests);
      const headers = new Headers(init.headers);
      headers.set("cookie", `__Host-kili=${w.services.webSessions.createSession(account, w.services.identities.key(tg(1))).sessionToken}`);
      headers.set("origin", ORIGIN);
      return realFetch(`http://127.0.0.1:${app.port}${path}`, { method: init.method, body: init.body, headers });
    });
    await useSvelteModules();
    move = await import(`${LIB}/local/migrate.ts`);
    store = await import(`${LIB}/local/store.ts`);
    otherTab = await import(`${LIB}/local/store.ts?tab=other`);
    ({ localApi } = await import(`${LIB}/local/backend.ts`));
  });
  afterAll(() => {
    for (const [n, d] of saved) d ? Object.defineProperty(globalThis, n, d) : delete (globalThis as Record<string, unknown>)[n];
  });

  let data: LocalData;
  beforeEach(async () => {
    w = setup();
    account = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile.id;
    app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN, auth: { passkeys: false, local: true } });
    onRequest = () => {};
    requests = 0;
    move.setMoving(false);
    data = newLocalData({ name: "alice", weight: 70, height: 170, gender: "nainen" }, w.clock.now);
  });
  afterEach(() => app.close());

  const online = () => w.services.drinks.since(account, 0).length;

  test("everything goes, and the device keeps nothing", async () => {
    for (let i = 0; i < 1100; i++) addDrink(data, beer, w.clock.now - i * HOUR_MS);
    data.favorites.push({ ...beer, id: data.nextId++, createdAt: 0 });
    await store.saveLocal(data);
    expect(await move.moveToAccount()).toEqual({ moved: { drinks: 1100, favorites: 1, mixes: 0 }, kept: NONE });
    expect(requests).toBe(3);
    expect(w.services.stats.localAccounts().moved).toEqual({ last30: 1, total: 1 }); // once, not per batch
    expect(online()).toBe(1100);
    expect(await store.loadLocal()).toBeNull();
  });

  test("a drink the account refuses (the device's clock is ahead) stays, and goes once its time has passed", async () => {
    addDrink(data, beer, w.clock.now - HOUR_MS);
    addDrink(data, beer, w.clock.now + 5 * MINUTE_MS);
    await store.saveLocal(data);
    move.setMoving(true);
    expect(await move.finishMove()).toContain("1 juoma on yhä vain tällä laitteella");
    expect(online()).toBe(1);
    expect((await store.loadLocal())!.drinks).toHaveLength(1);
    w.clock.now += 10 * MINUTE_MS;
    expect(await move.moveToAccount()).toEqual({ moved: { ...NONE, drinks: 1 }, kept: NONE });
    expect(online()).toBe(2);
  });

  test("a drink another tab logs during the move goes too", async () => {
    addDrink(data, beer, w.clock.now - HOUR_MS);
    await store.saveLocal(data);
    onRequest = (n) => n === 1 && otherTab.mutate((d) => void addDrink(d, beer, w.clock.now));
    expect((await move.moveToAccount()).moved.drinks).toBe(2);
    expect(online()).toBe(2);
    expect(await store.loadLocal()).toBeNull();
  });

  test("favourites and mixed drinks there is no room for stay", async () => {
    const favorite = (i: number) => ({ ...beer, description: `Olut ${i}` });
    let room = 0;
    while (w.services.favorites.add(account, favorite(100 + room)) === "added") room++;
    w.services.favorites.remove(account, w.services.favorites.list(account)[0]!.id);
    for (let i = 0; i < 3; i++) data.favorites.push({ ...favorite(i), id: data.nextId++, createdAt: 0 });
    data.mixes = [
      { id: data.nextId++, createdAt: 0, name: "Gin tonic", parts: [{ name: "Gin", cl: 4, percent: 37.5, kcal100: null, productId: null }] },
      { id: data.nextId++, createdAt: 0, name: "Rikki", parts: [] },
    ];
    await store.saveLocal(data);
    expect(await move.moveToAccount()).toEqual({ moved: { drinks: 0, favorites: 1, mixes: 1 }, kept: { drinks: 0, favorites: 2, mixes: 1 } });
    const left = (await store.loadLocal())!;
    expect(left.favorites.map((f) => f.description)).toEqual(["Olut 1", "Olut 2"]);
    expect(left.mixes!.map((m) => m.name)).toEqual(["Rikki"]);
  });

  test("a move cut short keeps what wasn't confirmed, and again adds nothing twice", async () => {
    for (let i = 0; i < 600; i++) addDrink(data, beer, w.clock.now - i * HOUR_MS);
    await store.saveLocal(data);
    onRequest = (n) => {
      if (n === 2) throw new TypeError("no network");
    };
    await expect(move.moveToAccount()).rejects.toThrow();
    expect((await store.loadLocal())!.drinks).toHaveLength(100);
    await move.moveToAccount();
    expect(online()).toBe(600);
    expect(w.services.stats.localAccounts().moved.total).toBe(1);
    expect(await store.loadLocal()).toBeNull();
  });

  test("who signs in without asking for a move hears of the drinks here, and they stay", async () => {
    addDrink(data, beer, w.clock.now);
    await store.saveLocal(data);
    expect(await move.finishMove()).toContain("yksi juoma, joka kirjattiin ilman tunnusta");
    expect(requests).toBe(0);
    expect((await store.loadLocal())!.drinks).toHaveLength(1);
    await store.clearLocal();
    expect(await move.finishMove()).toBeNull();
  });

  test("a slow catalogue doesn't hold up another tab, nor write over what it logs", async () => {
    await store.saveLocal(data);
    const answer = Promise.withResolvers<Serving>();
    const slow = localApi(() => answer.promise).log({ kind: "product", productId: "123456", serving: "x" });
    await Bun.sleep(5);
    await otherTab.mutate((d) => void addDrink(d, beer, Date.now()));
    answer.resolve({ ...beer, description: "Lonkero" });
    await slow;
    expect((await store.loadLocal())!.drinks.map((d) => d.description).sort()).toEqual(["Lonkero", "Olut"]);
  });
});
