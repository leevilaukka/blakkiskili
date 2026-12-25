// The website's offline outbox (web/src/lib/outbox-core.ts): when it sends waiting drinks and how
// often. The request storm of 2026-12-17 (a $effect calling flush in a loop, one waiting drink sent
// thousands of times a second) is the first case: however often flush is called, a failing queue
// gets one request per backoff step.

import { afterEach, describe, expect, test } from "bun:test";
import { BACKOFF_MS, backoffDelay, createCourier, ONLINE_GAP_MS, undoOf, type CourierDeps, type QueuedDrink, type QueuedItem, type Trigger } from "../web/src/lib/outbox-core.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const HOUR = 3_600_000;

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Timers run only when the test moves the clock. */
function fakeClock() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => (timers.set(++seq, { at: now + ms, fn }), seq),
    clearTimer: (h: unknown) => void timers.delete(h as number),
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
    async advance(ms: number) {
      await settle(); // timers that work already under way sets
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await settle();
      }
      now = until;
      await settle();
    },
  };
}

const drink = (key: string, at = 1): QueuedDrink => ({ key, owner: "tag", label: key, request: { kind: "repeat", at, key } });

/** The server: logs a key once, as POST /api/drinks does (test/web.test.ts). */
function fakeServer() {
  /** key → rows the server inserted under it (the unique index keeps it at 1; a server without one would not). */
  const logged = new Map<string, number>();
  let requests = 0;
  let mode: "up" | "down" | "hang" | "lose-answer" | "429" | "refuse" = "up";
  return {
    get requests() {
      return requests;
    },
    logged,
    set mode(m: typeof mode) {
      mode = m;
    },
    async send(d: QueuedItem, signal: AbortSignal) {
      requests++;
      if (mode === "down") throw new TypeError("NetworkError when attempting to fetch resource.");
      if (mode === "429") throw Object.assign(new Error("rate_limited"), { status: 429, code: "rate_limited" });
      if (mode === "refuse") throw Object.assign(new Error("invalid_time"), { status: 422, code: "invalid_time" });
      if (mode === "hang")
        return new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      if (d.undo !== undefined) logged.delete(d.undo);
      else if (!logged.has(d.key)) logged.set(d.key, 1); // a key already logged answers with that drink, inserting nothing
      if (mode === "lose-answer") throw new TypeError("NetworkError when attempting to fetch resource.");
    },
  };
}

function world(opts: { lock?: () => CourierDeps["lock"]; store?: Map<string, QueuedItem>; clock?: ReturnType<typeof fakeClock>; server?: ReturnType<typeof fakeServer> } = {}) {
  const clock = opts.clock ?? fakeClock();
  const server = opts.server ?? fakeServer();
  const store = opts.store ?? new Map<string, QueuedItem>();
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const refused: string[] = [];
  let delivered = 0;
  const courier = createCourier({
    load: async () => [...store.values()].sort((a, b) => a.request.at - b.request.at),
    send: (d, signal) => server.send(d, signal),
    remove: async (key) => void store.delete(key),
    classify: (e) => (e instanceof TypeError || (e as { status?: number }).status === 429 ? "retry" : "refused"),
    refused: (d) => refused.push(d.key),
    delivered: (n) => (delivered += n),
    sending: () => {},
    lock: opts.lock?.(),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5, // no jitter
    log: (event, fields) => events.push({ event, fields }),
  });
  return { clock, server, store, courier, events, refused, delivered: () => delivered };
}

describe("outbox", () => {
  test("flush called in a loop sends one request per backoff step, not a storm", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    server.mode = "down";
    // what the layout's effect did: flush again as soon as the last one finished, for 7 seconds
    let stop = false;
    const loop = (async () => {
      while (!stop) {
        await courier.flush("start");
        await Promise.resolve();
      }
    })();
    for (let ms = 0; ms < 7_000; ms += 100) await clock.advance(100);
    stop = true;
    await loop;
    // tries at 0, 2 s and 7 s (2 + 5): not thousands
    expect(server.requests).toBe(3);
    expect(store.has("a")).toBe(true);
  });

  test("backoff: 2, 5, 10, 30 s then every 60 s, with one timer, reset by a pass that gets through", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    server.mode = "down";
    await courier.flush("start");
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      expect(clock.pending()).toHaveLength(1);
      waits.push(clock.pending()[0]!);
      await clock.advance(clock.pending()[0]!);
    }
    expect(waits).toEqual([2_000, 5_000, 10_000, 30_000, 60_000, 60_000]);
    expect(server.requests).toBe(7);
    server.mode = "up";
    await clock.advance(60_000);
    expect(store.size).toBe(0);
    expect(clock.pending()).toHaveLength(0); // nothing waits: no timer
    // the next failure starts from 2 s again
    store.set("b", drink("b"));
    server.mode = "down";
    await courier.flush("visible");
    expect(clock.pending()).toEqual([2_000]);
  });

  test("jitter stays within ±20% of the step", () => {
    expect(backoffDelay(1, () => 0)).toBe(1_600);
    expect(backoffDelay(1, () => 1)).toBe(2_400);
    expect(backoffDelay(99, () => 0.5)).toBe(BACKOFF_MS.at(-1)!);
  });

  test("repeated automatic triggers during the backoff send nothing; online and the button go at once", async () => {
    const { clock, server, store, courier, events } = world();
    store.set("a", drink("a"));
    server.mode = "down";
    await courier.flush("start");
    expect(server.requests).toBe(1);
    for (const t of ["visible", "sync", "start", "account", "visible", "sync"] as Trigger[]) await courier.flush(t);
    await clock.advance(1_000);
    expect(server.requests).toBe(1);
    expect(events.filter((e) => e.event === "outbox.flush.skip" && e.fields.reason === "backoff")).toHaveLength(6);
    await courier.flush("manual");
    expect(server.requests).toBe(2);
    server.mode = "up";
    await courier.flush("online");
    expect(server.requests).toBe(3);
    expect(store.size).toBe(0);
  });

  test("calls while a pass runs share it", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    server.mode = "hang";
    const passes = [courier.flush("start"), courier.flush("sync"), courier.flush("manual"), courier.flush("online")];
    await settle();
    expect(server.requests).toBe(1);
    await clock.advance(12_000); // aborted: a lost connection
    await Promise.all(passes);
    expect(server.requests).toBe(1);
    expect(store.has("a")).toBe(true);
    expect(clock.pending()).toEqual([2_000]);
  });

  test("a send with no answer is aborted after 12 s and tried again later", async () => {
    const { clock, server, store, courier, events } = world();
    store.set("a", drink("a"));
    server.mode = "hang";
    void courier.flush("start");
    await clock.advance(11_999);
    expect(events.some((e) => e.event === "outbox.request.failure")).toBe(false);
    await clock.advance(1);
    expect(events.find((e) => e.event === "outbox.request.failure")?.fields).toMatchObject({ key: "a", error: "timeout", outcome: "retry" });
    server.mode = "up";
    await clock.advance(2_000);
    expect(store.size).toBe(0);
    expect(server.logged.get("a")).toBe(1);
  });

  test("an answer lost after the server logged the drink: sent again with the same key, logged once", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    server.mode = "lose-answer";
    await courier.flush("start");
    expect(store.has("a")).toBe(true);
    server.mode = "up";
    await clock.advance(2_000);
    expect(server.requests).toBe(2);
    expect([...server.logged.keys()]).toEqual(["a"]);
    expect(server.logged.get("a")).toBe(1);
  });

  test("a 429 stops the pass and waits for the backoff, it doesn't spin", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    store.set("b", drink("b", 2));
    server.mode = "429";
    for (let i = 0; i < 100; i++) await courier.flush("start");
    expect(server.requests).toBe(1); // b isn't tried behind a stopped a
    server.mode = "up";
    await clock.advance(2_000);
    expect(store.size).toBe(0);
  });

  test("a drink the server refuses is dropped and reported; the rest go", async () => {
    const { server, store, courier, refused, delivered } = world();
    store.set("a", drink("a"));
    server.mode = "refuse";
    await courier.flush("start");
    expect(refused).toEqual(["a"]);
    expect(store.size).toBe(0);
    expect(delivered()).toBe(0);
  });

  test("a drink logged while offline schedules one retry", async () => {
    const { clock, store, courier } = world();
    store.set("a", drink("a"));
    courier.failed(); // logDrink's own send got no answer
    courier.failed(); // and another
    expect(clock.pending()).toEqual([2_000]); // one timer, not two
    await clock.advance(2_000);
    expect(store.size).toBe(0);
  });

  test("two tabs: one sends while the other holds back, each drink once", async () => {
    const clock = fakeClock();
    const server = fakeServer();
    const store = new Map<string, QueuedItem>([
      ["a", drink("a")],
      ["b", drink("b", 2)],
    ]);
    let held = false;
    const sharedLock = () => async (work: () => Promise<void>) => {
      if (held) return false;
      held = true;
      try {
        await work();
        return true;
      } finally {
        held = false;
      }
    };
    const one = world({ clock, server, store, lock: sharedLock });
    const two = world({ clock, server, store, lock: sharedLock });
    server.mode = "hang";
    void one.courier.flush("start");
    await settle();
    await two.courier.flush("start");
    expect(two.events.some((e) => e.event === "outbox.flush.skip" && e.fields.reason === "locked")).toBe(true);
    server.mode = "up";
    await clock.advance(12_000); // one's request aborted; both retry later, one at a time
    await clock.advance(60_000);
    expect(store.size).toBe(0);
    expect(server.logged.get("a")).toBe(1);
    expect(server.logged.get("b")).toBe(1);
  });

  test("without Web Locks two tabs may both send, and the key still logs each drink once", async () => {
    const clock = fakeClock();
    const server = fakeServer();
    const store = new Map<string, QueuedItem>([["a", drink("a")]]);
    const one = world({ clock, server, store });
    const two = world({ clock, server, store });
    await Promise.all([one.courier.flush("start"), two.courier.flush("start")]);
    expect(server.requests).toBe(2);
    expect(server.logged.get("a")).toBe(1);
    expect(store.size).toBe(0);
  });
});

describe("outbox: what the backoff has to hold against", () => {
  test("a connection that flaps: online at once, then no more than it and the retry timer every ONLINE_GAP_MS", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    server.mode = "down";
    // offline/online back and forth every 10 ms for 7 seconds
    for (let ms = 0; ms < 7_000; ms += 10) {
      await courier.flush("online");
      await clock.advance(10);
    }
    expect(server.requests).toBeLessThanOrEqual(2 * Math.ceil(7_000 / ONLINE_GAP_MS)); // it was 700
    server.mode = "up";
    await clock.advance(ONLINE_GAP_MS);
    await courier.flush("online");
    expect(store.size).toBe(0);
  });

  test("a queue that can't be written (IndexedDB failing after the send) waits as any failure, and logs once", async () => {
    const { clock, server, store, courier } = world();
    store.set("a", drink("a"));
    const remove = store.delete.bind(store);
    store.delete = () => {
      throw new DOMException("quota", "QuotaExceededError");
    };
    for (let ms = 0; ms < 7_000; ms += 100) {
      await courier.flush("visible");
      await clock.advance(100);
    }
    expect(server.requests).toBe(3); // at 0, 2 and 7 s
    expect(server.logged.get("a")).toBe(1);
    store.delete = remove;
    await clock.advance(BACKOFF_MS[2]);
    expect(store.size).toBe(0);
  });

  test("a queue that can't be read sends nothing and doesn't spin", async () => {
    const { clock, server, events, courier, store } = world();
    store.values = () => {
      throw new DOMException("closed", "InvalidStateError");
    };
    for (let i = 0; i < 100; i++) await courier.flush("start");
    expect(server.requests).toBe(0);
    expect(events.filter((e) => e.event === "outbox.flush.skip" && e.fields.reason === "error")).toHaveLength(1);
    expect(clock.pending()).toHaveLength(1);
  });

  test("a drink taken back is told to the server after the pass that was sending it", async () => {
    const { clock, server, store, courier, delivered } = world();
    const a = drink("a");
    store.set("a", a);
    server.mode = "lose-answer"; // logged there, and the phone doesn't know
    await courier.flush("start");
    expect(server.logged.has("a")).toBe(true);
    // Kumoa: the drink's place in the queue goes to its undoing
    store.delete("a");
    store.set(undoOf(a).key, undoOf(a));
    server.mode = "up";
    await clock.advance(2_000);
    expect(server.logged.has("a")).toBe(false);
    expect(store.size).toBe(0);
    expect(delivered()).toBe(0); // no "1 drink sent"
  });
});

// The real API behind the outbox: what the request storm of 2026-12-17 did, and what a lost
// answer, an undo and another account's session leave in the log.
describe("outbox against the server", () => {
  const ORIGIN = "https://kili.test";
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  function online() {
    const w = setup();
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
    apps.push(app);
    const account = (id: number, name: string) => {
      const profile = w.services.accounts.register(tg(id), { name, weight: 80, height: 180, gender: "mies" }).profile;
      return { id: profile.id, cookie: `__Host-kili=${w.services.webSessions.createSession(profile.id, null).sessionToken}`, logged: () => w.services.drinks.since(profile.id, 0) };
    };
    const alice = account(1, "alice");
    const bob = account(2, "bob");
    const net = { posts: 0, statuses: [] as number[], loseAnswers: false, cookie: alice.cookie };
    const call = async (method: string, path: string, body?: unknown) => {
      net.posts++;
      const res = await app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie: net.cookie, origin: ORIGIN, "x-kili": "1" }, body: body === undefined ? undefined : JSON.stringify(body) }));
      net.statuses.push(res.status);
      if (net.loseAnswers) throw new TypeError("Failed to fetch");
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status, code: data.error });
      return data;
    };
    const tagOf = async (cookie: string) => ((await (await app(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }))).json()) as { outboxTag: string }).outboxTag;
    /** A tab (or a restarted browser) over `store`, with the page's own rules for errors (outbox.svelte.ts). */
    const tab = (store: Map<string, QueuedItem>) => {
      const clock = fakeClock();
      const refused: string[] = [];
      const courier = createCourier({
        load: async () => [...store.values()].sort((a, b) => a.request.at - b.request.at),
        send: async (d) => void (await (d.undo !== undefined ? call("DELETE", `/api/drinks/key/${d.undo}?owner=${d.owner}`) : call("POST", "/api/drinks", { ...d.request, owner: d.owner }))),
        remove: async (key) => void store.delete(key),
        classify: (e) => {
          const { status, code } = e as { status?: number; code?: string };
          return e instanceof TypeError || status === 401 || code === "other_account" || status === 429 || (status ?? 0) >= 500 ? "retry" : "refused";
        },
        refused: (d) => refused.push(d.key),
        delivered: () => {},
        sending: () => {},
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        random: () => 0.5,
      });
      return { clock, courier, refused };
    };
    const beer = (owner: string, n = 1): QueuedDrink => {
      const key = `drink-number-${String(n).padStart(6, "0")}`;
      return { key, owner, label: "Olut", request: { kind: "custom", cl: 33, percent: 5, at: w.clock.now - n * 1000, key } };
    };
    return { ...w, app, alice, bob, net, call, tab, tagOf, beer };
  }

  test("the storm: a drink the server has and answers for in vain, with flush called without a pause", async () => {
    const w = online();
    const store = new Map<string, QueuedItem>();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    store.set(d.key, d);
    w.net.loseAnswers = true;
    const { courier } = w.tab(store);
    for (let i = 0; i < 1_000; i++) await courier.flush(i % 2 ? "visible" : "account");
    expect(w.net.posts).toBe(1); // it was about 1,000 in seven seconds
    expect(w.alice.logged()).toHaveLength(1);
  });

  test("should a page storm all the same, the server holds it off and logs the drink once", async () => {
    const w = online();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    const posts = Array.from({ length: 1_000 }, () => w.call("POST", "/api/drinks", { ...d.request, owner: d.owner }).catch(() => null));
    await Promise.all(posts);
    const count = (s: number) => w.net.statuses.filter((x) => x === s).length;
    expect(count(201)).toBe(1);
    expect(count(429)).toBeGreaterThan(850); // 120 a minute are let in
    expect(w.alice.logged()).toHaveLength(1);
  });

  test("the browser closed between the server's logging and the queue's clearing: once in the log after a restart", async () => {
    const w = online();
    const tag = await w.tagOf(w.alice.cookie);
    const store = new Map<string, QueuedItem>([1, 2, 3].map((n) => [w.beer(tag, n).key, w.beer(tag, n)]));
    // the first run dies after its second drink got there: nothing after it is known to this browser
    const first = w.tab(store);
    const remove = store.delete.bind(store);
    let removed = 0;
    store.delete = (key) => {
      if (removed++ > 0) throw new Error("closed");
      return remove(key);
    };
    await first.courier.flush("start");
    expect(w.alice.logged()).toHaveLength(2);
    store.delete = remove;
    await w.tab(store).courier.flush("start");
    expect(store.size).toBe(0);
    expect(w.alice.logged()).toHaveLength(3);
  });

  test("several tabs and the service worker at once, without a lock: each drink once", async () => {
    const w = online();
    const tag = await w.tagOf(w.alice.cookie);
    const store = new Map<string, QueuedItem>([1, 2, 3, 4].map((n) => [w.beer(tag, n).key, w.beer(tag, n)]));
    await Promise.all(Array.from({ length: 4 }, () => w.tab(store).courier.flush("online")));
    expect(w.alice.logged()).toHaveLength(4);
    expect(store.size).toBe(0);
  });

  test("another tab signed in to another account: the drinks wait for theirs and never go to the other's log", async () => {
    const w = online();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    const store = new Map<string, QueuedItem>([[d.key, d]]);
    const { clock, courier, refused } = w.tab(store);
    w.net.cookie = w.bob.cookie; // this tab still shows Alice
    await courier.flush("start");
    expect(w.net.statuses).toEqual([409]);
    expect(w.bob.logged()).toEqual([]);
    expect([store.size, refused.length]).toEqual([1, 0]);
    w.net.cookie = w.alice.cookie;
    await clock.advance(2_000);
    while (store.size) await Bun.sleep(5); // the timer's pass, over a real connection
    expect(w.alice.logged()).toHaveLength(1);
  });

  test("a drink taken back whose answer was lost is taken out of the log, and only that one", async () => {
    const w = online();
    const tag = await w.tagOf(w.alice.cookie);
    w.services.drinks.add(w.alice.id, 12_000, "Toinen", { at: w.clock.now - HOUR });
    const d = w.beer(tag);
    const store = new Map<string, QueuedItem>([[d.key, d]]);
    w.net.loseAnswers = true;
    const { courier } = w.tab(store);
    await courier.flush("start");
    expect(w.alice.logged()).toHaveLength(2);
    store.delete(d.key);
    store.set(undoOf(d).key, undoOf(d));
    w.net.loseAnswers = false;
    await courier.flush("manual");
    expect(w.alice.logged().map((x) => x.description)).toEqual(["Toinen"]);
    expect(store.size).toBe(0);
    // one the server never had, or was told of twice, is fine too
    expect(await w.call("DELETE", `/api/drinks/key/${d.key}?owner=${tag}`)).toEqual({ ok: true, deleted: false } as object);
    // an older page or service worker that takes an undo for a drink logs nothing
    await expect(w.call("POST", "/api/drinks", undoOf(d).request)).rejects.toMatchObject({ status: 400 });
    // the key opens nobody else's log
    const own = w.beer(tag, 2);
    await w.call("POST", "/api/drinks", own.request);
    w.net.cookie = w.bob.cookie;
    expect(await w.call("DELETE", `/api/drinks/key/${own.key}`)).toEqual({ ok: true, deleted: false } as object);
    await expect(w.call("DELETE", `/api/drinks/key/${own.key}?owner=${tag}`)).rejects.toMatchObject({ status: 409 });
    expect(w.alice.logged()).toHaveLength(2);
  });

  test("a drink whose key can't be written isn't logged without it", async () => {
    const w = online();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    const { drinks } = w.services;
    const setKey = drinks.setKey.bind(drinks);
    drinks.setKey = () => {
      throw new Error("disk full");
    };
    const log = console.error;
    console.error = () => {};
    await expect(w.call("POST", "/api/drinks", d.request)).rejects.toMatchObject({ status: 500 });
    console.error = log;
    drinks.setKey = setKey;
    expect(w.alice.logged()).toEqual([]);
    await w.call("POST", "/api/drinks", d.request);
    expect(w.alice.logged()).toHaveLength(1);
  });
});
