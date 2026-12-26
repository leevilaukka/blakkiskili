// The website's outbox as the page runs it: #lib/drinks/outbox.svelte.ts itself (its state, its storage)
// under the layout's own $effect, with a fake network, IndexedDB and clock. The courier alone is in
// test/outbox.test.ts, but the request storm of 2026-12-17 was in neither: the layout's effect read
// the outbox's state and so ran again after every failed send.
//
// Needs web/node_modules (`cd web && bun install`); skipped without, and CI installs it first.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { join } from "node:path";
import type { LogDrinkRequest } from "../shared/api.ts";
import type { Trigger } from "../web/src/lib/drinks/outbox-core.ts";
import { fakeIndexedDB } from "./support/fakeidb.ts";
import { defineModule, hasSvelte, LIB, useSvelteModules } from "./support/sveltemodules.ts";

const NAMES = ["window", "document", "localStorage", "sessionStorage", "indexedDB", "navigator", "fetch"] as const;
/** A storm is a loop with no end: past this many requests the fake network goes silent, so the test fails instead of hanging. */
const STORM = 500;

type Item = { key: string; owner: string; undo?: string };
// The modules' own types need the DOM's, which the bot's type check doesn't have.
type Queued = { key: string; label: string };
interface Outbox {
  outbox: { waiting: Queued[]; undoing: number; sending: boolean };
  logDrink(drink: LogDrinkRequest, label: string): Promise<{ drink?: { description: string }; queued?: Queued }>;
  cancel(drink: Queued): Promise<void>;
  flush(trigger: Trigger): Promise<void>;
  sendBeforeLeaving(): Promise<void>;
  forgetOutbox(): Promise<void>;
}
type NoteOptions = { undo?: boolean; drink?: { id: number; description: string }; queued?: Queued };
interface Note {
  drinkNote: { current: ({ text: string; error: boolean } & NoteOptions) | null };
  showNote(text: string, options?: NoteOptions): number;
  hideNote(): void;
  undoLast(): Promise<void>;
}
type Session = { me: { outboxTag: string } | null; ready: boolean };

/** The layout's effect that starts the outbox, word for word. */
async function layoutEffect(): Promise<string> {
  const source = await Bun.file(join(LIB, "../routes/+layout.svelte")).text();
  const from = source.indexOf("const outboxTag = $derived(");
  const to = source.indexOf("\n  });\n", from);
  const effect = source.slice(from, to + 6);
  if (from < 0 || !effect.includes("$effect(") || !effect.includes("startOutbox()")) throw new Error("The layout's outbox effect has moved: point layoutEffect() at it");
  return effect;
}

const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};

describe.skipIf(!hasSvelte)("the outbox on the page", () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const idb = fakeIndexedDB();
  const net = { posts: [] as { method: string; path: string; body: Record<string, unknown> | null }[], answer: (async () => new Response("{}")) as (method: string, path: string, body: Record<string, unknown> | null) => Promise<Response> };
  let outbox: Outbox;
  let note: Note;
  let session: Session;
  /** Runs the layout's effect. `readsState`: what starts the outbox reads its state, as it did on 2026-12-17; `noUntrack`: and nothing hides that from the effect. */
  let mount: (as?: { readsState?: boolean; noUntrack?: boolean }) => () => void;
  let stop: (() => void) | null = null;
  const random = Math.random;
  const debug = console.debug;

  beforeAll(async () => {
    for (const n of NAMES) saved.set(n, Object.getOwnPropertyDescriptor(globalThis, n));
    const storage = () => {
      const m = new Map<string, string>();
      return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    };
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", new EventTarget());
    set("document", Object.assign(new EventTarget(), { visibilityState: "visible", documentElement: { dataset: {} } }));
    set("localStorage", storage());
    set("sessionStorage", storage());
    set("indexedDB", idb.indexedDB);
    set("navigator", {}); // no service worker, no Web Locks
    set("fetch", (path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      net.posts.push({ method: init.method ?? "GET", path, body });
      if (net.posts.length > STORM) return new Promise(() => {});
      return Promise.race([net.answer(init.method ?? "GET", path, body), new Promise((_, no) => init.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))))]);
    });
    await useSvelteModules();
    const effect = await layoutEffect();
    const path = defineModule(
      "layouteffect.svelte.ts",
      `import { untrack as hidden } from "svelte";
       import { session } from "./session.svelte.ts";
       import { outbox, startOutbox as start } from "./drinks/outbox.svelte.ts";
       const onScreen = false, updateBadge = async () => {}, clearBadge = () => {};
       export const mount = ({ readsState = false, noUntrack = false } = {}) => {
         const untrack = noUntrack ? (fn) => fn() : hidden;
         const startOutbox = async () => {
           if (readsState) void (outbox.sending, outbox.waiting.length);
           // as in 2026-12: past the pass that just ended (now "sending" is over a moment before the pass is, which alone would hide a loop)
           if (readsState && noUntrack) for (let i = 0; i < 20; i++) await null;
           start();
         };
         return $effect.root(() => { ${effect} });
       };`,
    );
    outbox = await import(`${LIB}/drinks/outbox.svelte.ts`);
    note = await import(`${LIB}/drinks/drinknote.svelte.ts`);
    ({ session } = await import(`${LIB}/session.svelte.ts`));
    ({ mount } = (await import(path)) as { mount: typeof mount });
    session.ready = true;
  });

  afterAll(() => {
    for (const [n, d] of saved) {
      if (d) Object.defineProperty(globalThis, n, d);
      else delete (globalThis as Record<string, unknown>)[n];
    }
  });

  const signIn = (tag: string | null) => (session.me = tag ? { outboxTag: tag } : null);

  beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse("2026-12-17T20:00:00Z") });
    Math.random = () => 0.5; // no jitter
    console.debug = () => {};
    idb.mode = "ok";
    net.posts = [];
    offline();
    signIn("alice");
  });
  afterEach(async () => {
    stop?.();
    stop = null;
    idb.mode = "ok";
    online();
    for (const tag of ["alice", "bob"]) {
      signIn(tag);
      await outbox.forgetOutbox();
    }
    note.hideNote();
    await settle();
    jest.useRealTimers();
    Math.random = random;
    console.debug = debug;
    idb.outbox().clear();
  });

  const offline = () => (net.answer = () => Promise.reject(new TypeError("NetworkError when attempting to fetch resource.")));
  /** The server: logs a key once. */
  const logged = new Map<string, { id: number; description: string }>();
  function online(loseAnswers = false) {
    if (!loseAnswers) logged.clear();
    net.answer = async (method, path, body) => {
      const key = method === "DELETE" ? path.match(/key\/([^?]+)/)?.[1] : (body?.key as string);
      if (method === "DELETE") return Response.json({ ok: true, deleted: logged.delete(key!) });
      if (!logged.has(key!)) logged.set(key!, { id: logged.size + 1, description: "Olut" });
      if (loseAnswers) throw new TypeError("Failed to fetch");
      return Response.json(logged.get(key!), { status: 201 });
    };
  }
  async function advance(ms: number, step = 100) {
    await settle();
    for (let t = 0; t < ms; t += step) {
      jest.advanceTimersByTime(Math.min(step, ms - t));
      await settle();
    }
  }
  const items = () => [...idb.outbox().values()] as Item[];
  const waitingDrink = { key: "waiting-drink-0001", owner: "alice", label: "Olut", request: { kind: "preset", id: "olut", at: Date.parse("2026-12-17T19:59:00Z"), key: "waiting-drink-0001" } };

  // The backoff, the layout's untrack and the module's not reading its state each stop the storm by
  // themselves; the tests hold them one at a time (each fails without its own).
  for (const [name, as] of [
    ["as it is", {}],
    ["as it was: the effect follows the outbox's `sending`, which each try changes", { readsState: true, noUntrack: true }],
  ] as const) {
    test(`the storm of 2026-12-17, a drink waiting without a connection for 7 seconds, ${name}`, async () => {
      idb.outbox().set(waitingDrink.key, waitingDrink);
      stop = mount(as);
      await advance(7_000);
      expect(net.posts).toHaveLength(3); // at 0, 2 and 7 s; it was about 1,000
      expect(items().map((i) => i.key)).toEqual([waitingDrink.key]);
    });
  }

  for (const [name, as] of [
    ["the layout's untrack hides the outbox's state from its effect", { readsState: true }],
    ["starting the outbox reads none of its state to begin with", { noUntrack: true }],
  ] as const) {
    test(name, async () => {
      stop = mount(as);
      await settle();
      const calls = idb.calls; // each run of the effect reads the storage
      outbox.outbox.sending = true;
      outbox.outbox.waiting = [waitingDrink];
      await settle();
      outbox.outbox.sending = false;
      await settle();
      expect(idb.calls).toBe(calls);
      signIn("bob"); // and it does run again when the account changes
      await settle();
      expect(idb.calls).toBeGreaterThan(calls);
    });
  }

  test("a drink is in the storage before its first try is answered: the app closed meanwhile loses nothing", async () => {
    net.answer = () => new Promise(() => {}); // sent, and then the phone ends the app
    void outbox.logDrink({ kind: "preset", id: "olut" }, "Olut").catch(() => {});
    await settle();
    expect(net.posts).toHaveLength(1);
    expect(items()).toMatchObject([{ owner: "alice", request: { kind: "preset", id: "olut", at: Date.now(), key: net.posts[0]!.body!.key } }]);
    expect(outbox.outbox.waiting).toEqual([]); // on its way, not waiting
    await advance(12_000); // for the test's own end: aborted, and queued
    expect(outbox.outbox.waiting).toHaveLength(1);
    expect(items()).toHaveLength(1);
  });

  test("a drink that got through leaves nothing behind, and isn't sent by a pass meanwhile", async () => {
    online();
    let answer!: () => void;
    const server = net.answer;
    net.answer = async (...a) => {
      await new Promise<void>((r) => (answer = r));
      return server(...a);
    };
    const tapped = outbox.logDrink({ kind: "preset", id: "olut" }, "Olut");
    await settle();
    await outbox.flush("visible"); // another reason to look at the queue
    expect(net.posts).toHaveLength(1);
    answer();
    expect(await tapped).toMatchObject({ drink: { description: "Olut" } });
    await settle();
    expect(items()).toEqual([]);
  });

  test("an answer cut off after its headers counts as none: the drink waits and is logged once", async () => {
    online();
    const server = net.answer;
    net.answer = async (...a) => {
      await server(...a);
      return new Response('{"id":', { status: 201 });
    };
    expect(await outbox.logDrink({ kind: "preset", id: "olut" }, "Olut")).toMatchObject({ queued: { label: "Olut" } });
    net.answer = server;
    await advance(2_000);
    expect(logged.size).toBe(1);
    expect(outbox.outbox.waiting).toEqual([]);
  });

  test("Kumoa on a waiting drink whose answer was lost: the server is told, and nothing stays", async () => {
    online(true);
    const r = await outbox.logDrink({ kind: "preset", id: "olut" }, "Olut");
    expect(logged.size).toBe(1);
    note.showNote("Tallennettu", { undo: true, queued: r.queued });
    net.answer = async (method, path) => Response.json({ ok: true, deleted: logged.delete(path.match(/key\/([^?]+)/)![1]!) && method === "DELETE" });
    await note.undoLast();
    await settle();
    expect(logged.size).toBe(0);
    expect(items()).toEqual([]);
    expect(outbox.outbox.undoing).toBe(0);
  });

  test("Kumoa on a waiting drink that got through just before it: that drink goes, never the latest of the log", async () => {
    const r = await outbox.logDrink({ kind: "preset", id: "olut" }, "Olut");
    online();
    await advance(2_000); // sent by itself; the note still offers Kumoa
    expect(logged.size).toBe(1);
    note.showNote("Tallennettu", { undo: true, queued: r.queued });
    await note.undoLast();
    await settle();
    expect(net.posts.at(-1)).toMatchObject({ method: "DELETE", path: `/api/drinks/key/${r.queued!.key}?owner=alice` });
    expect(net.posts.some((p) => p.path === "/api/drinks/undo")).toBe(false);
  });

  test("the note's Kumoa names its own drink; one gone already is fine; a lost answer can be tried again", async () => {
    note.showNote("Lisätty", { undo: true, drink: { id: 7, description: "Eilinen" } });
    await note.undoLast(); // no connection
    expect(note.drinkNote.current).toMatchObject({ error: true, undo: true, drink: { id: 7 } });
    net.answer = async () => Response.json({ error: "not_found" }, { status: 404 }); // the first try had got there
    await note.undoLast();
    expect(net.posts.map((p) => `${p.method} ${p.path}`)).toEqual(["DELETE /api/drinks/7", "DELETE /api/drinks/7"]);
    expect(note.drinkNote.current).toMatchObject({ error: false });
    expect(note.drinkNote.current!.text).toContain("Eilinen");
  });

  test("storage that fails or never answers: the drink waits in memory and goes when it can", async () => {
    for (const mode of ["read-only", "broken", "silent"] as const) {
      idb.mode = mode;
      offline();
      const tapped = outbox.logDrink({ kind: "preset", id: "olut" }, mode);
      await advance(6_000); // the storage's time limit
      const { queued } = await tapped;
      expect(queued).toBeDefined();
      online();
      void outbox.flush("manual");
      await advance(20_000, 500); // a silent storage takes its time limit at every step
      expect([mode, [...logged.keys()]]).toEqual([mode, [queued!.key]]);
      expect(outbox.outbox.waiting).toEqual([]);
      expect(outbox.outbox.sending).toBe(false);
    }
  });

  test("entries that aren't ones are thrown away, and the rest go", async () => {
    const store = idb.outbox();
    store.set("junk", { key: "junk" });
    store.set("junk2", { key: "junk2", owner: "alice", label: "x", request: { kind: "preset", at: NaN, key: "junk2" } });
    store.set(waitingDrink.key, waitingDrink);
    online();
    stop = mount();
    await outbox.flush("manual");
    await settle();
    expect([...logged.keys()]).toEqual([waitingDrink.key]);
    expect(items()).toEqual([]);
  });

  test("signed out in the middle of a pass, and another account in: nothing more goes, and it waits for its own", async () => {
    for (const n of [1, 2, 3]) idb.outbox().set(`drink-of-alice-${n}`, { ...waitingDrink, key: `drink-of-alice-${n}`, request: { ...waitingDrink.request, at: waitingDrink.request.at + n, key: `drink-of-alice-${n}` } });
    online();
    const server = net.answer;
    net.answer = async (...a) => {
      signIn("bob"); // while the first is on its way
      return server(...a);
    };
    await outbox.flush("manual");
    await advance(60_000, 1_000);
    expect(net.posts.every((p) => p.body!.owner === "alice")).toBe(true);
    expect([...logged.keys()]).toEqual(["drink-of-alice-1"]);
    // Bob signing out here deletes his own queue only
    await outbox.forgetOutbox();
    expect(items().map((i) => i.key)).toEqual(["drink-of-alice-2", "drink-of-alice-3"]);
    signIn("alice");
    net.answer = server;
    await outbox.flush("account");
    expect(logged.size).toBe(3);
  });

  test("signing out sends an undoing that waits, too", async () => {
    online(true);
    const r = await outbox.logDrink({ kind: "preset", id: "olut" }, "Olut");
    offline();
    await outbox.cancel(r.queued!);
    await settle();
    expect([outbox.outbox.waiting.length, outbox.outbox.undoing]).toEqual([0, 1]);
    net.answer = async (_m, path) => Response.json({ ok: true, deleted: logged.delete(path.match(/key\/([^?]+)/)![1]!) });
    await outbox.sendBeforeLeaving();
    expect(logged.size).toBe(0);
  });

  test("what another account left goes after a week, also with nobody signed in", async () => {
    idb.outbox().set("old", { ...waitingDrink, key: "old", owner: "carol", request: { ...waitingDrink.request, key: "old", at: Date.now() - 8 * 86_400_000 } });
    idb.outbox().set("new", { ...waitingDrink, key: "new", owner: "carol", request: { ...waitingDrink.request, key: "new" } });
    signIn(null);
    await outbox.flush("account");
    expect(items().map((i) => i.key)).toEqual(["new"]);
    expect(net.posts).toEqual([]);
  });
});
