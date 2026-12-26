// The website's offline outbox (web/src/lib/drinks/outbox-core.ts): when it sends waiting drinks and how
// often. The request storm of 2026-12-17 (a $effect calling flush in a loop, one waiting drink sent
// thousands of times a second) is the first case: however often flush is called, a failing queue
// gets one request per backoff step.

import { afterEach, describe, expect, test } from "bun:test";
import { BACKOFF_MS, backoffDelay, createCourier, isQueued, LOCK_PATIENCE_MS, ONLINE_GAP_MS, outcomeOf, sendInBackground, undoOf, type CourierDeps, type QueuedDrink, type QueuedItem, type Trigger } from "../web/src/lib/drinks/outbox-core.ts";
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

describe("outbox: what must not get it stuck", () => {
  /** A courier over `store` whose sends answer as `answer` says. */
  function courierOf(store: Map<string, QueuedItem>, answer: (item: QueuedItem) => { status: number | null; code?: string } | void, deps: Partial<CourierDeps> = {}) {
    const clock = fakeClock();
    const sent: string[] = [];
    const refused: string[] = [];
    const courier = createCourier({
      load: async () => [...store.values()].sort((a, b) => a.request.at - b.request.at),
      send: async (item) => {
        sent.push(item.key);
        const failed = answer(item);
        if (failed) throw failed;
      },
      remove: async (key) => void store.delete(key),
      classify: (e, item) => outcomeOf((e as { status: number | null }).status, (e as { code?: string }).code, item, clock.now()),
      refused: (item) => refused.push(item.key),
      delivered: () => {},
      sending: () => {},
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      random: () => 0.5,
      ...deps,
    });
    return { clock, courier, sent, refused };
  }
  const queueOf = (...items: QueuedItem[]) => new Map(items.map((i) => [i.key, i]));

  test("what each answer means for the entry", () => {
    const now = 10 * HOUR;
    const d = drink("a", now - 5_000);
    const of = (status: number | null, code?: string, item: QueuedItem = d) => outcomeOf(status, code, item, now);
    expect([of(null), of(502, "network"), of(504, "network"), of(401, "unauthorized"), of(429, "rate_limited"), of(409, "other_account"), of(403, "suspended")]).toEqual(Array(7).fill("retry"));
    expect([of(500, "server_error"), of(500, "error")]).toEqual(["later", "later"]);
    expect(of(410, "taken_back")).toBe("gone");
    expect([of(400, "bad_request"), of(404, "not_found"), of(422, "too_much"), of(403, "forbidden")]).toEqual(Array(4).fill("refused"));
    // the phone's clock is ahead of the server's: the tap's time is fine in a moment; an old drink's never is
    expect(of(422, "invalid_time")).toBe("later");
    expect(of(422, "invalid_time", drink("a", now - 2 * HOUR))).toBe("refused");
  });

  test("a drink only the server can't handle waits aside: the rest go, and it is tried with the backoff", async () => {
    const store = queueOf(drink("bad", 1), drink("b", 2), drink("c", 3));
    const { clock, courier, sent } = courierOf(store, (i) => (i.key === "bad" ? { status: 500 } : undefined));
    for (let i = 0; i < 50; i++) await courier.flush("visible");
    expect([...store.keys()]).toEqual(["bad"]);
    expect(sent).toEqual(["bad", "b", "c"]);
    await clock.advance(7_000);
    expect(sent.filter((k) => k === "bad")).toHaveLength(3); // 0, 2 and 7 s
  });

  test("a server that fails at everything isn't asked about the whole queue every time", async () => {
    const store = queueOf(...Array.from({ length: 40 }, (_, i) => drink(`d${i}`, i)));
    const { courier, sent } = courierOf(store, () => ({ status: 500 }));
    await courier.flush("start");
    expect(sent).toHaveLength(3);
    expect(store.size).toBe(40);
  });

  test("a suspended account's drinks and undoings wait, they aren't dropped", async () => {
    const store = queueOf(drink("a"), undoOf(drink("b", 2)));
    const { courier, refused } = courierOf(store, () => ({ status: 403, code: "suspended" }));
    await courier.flush("start");
    expect([store.size, refused.length]).toEqual([2, 0]);
  });

  test("a drink deleted since is dropped without a word", async () => {
    const store = queueOf(drink("a"));
    const { courier, refused, clock } = courierOf(store, () => ({ status: 410, code: "taken_back" }));
    await courier.flush("start");
    expect([store.size, refused.length, clock.pending().length]).toEqual([0, 0, 0]);
  });

  test("a drink queued while a pass runs keeps its retry when the pass ends well", async () => {
    const store = queueOf(drink("a"));
    const w = courierOf(store, () => {
      if (store.has("b")) return;
      store.set("b", drink("b", 2)); // tapped now, its own try got no answer
      w.courier.failed();
    });
    await w.courier.flush("start");
    expect([...store.keys()]).toEqual(["b"]);
    expect(w.clock.pending()).toEqual([2_000]);
    await w.clock.advance(2_000);
    expect(store.size).toBe(0);
  });

  test("a lock that is never let go (a tab the phone froze in the middle) is passed by after a while", async () => {
    const store = queueOf(drink("a"));
    const { clock, courier, sent } = courierOf(store, () => undefined, { lock: async () => false });
    await courier.flush("start");
    await clock.advance(LOCK_PATIENCE_MS - 1);
    expect(sent).toEqual([]);
    await clock.advance(5_000);
    expect(sent).toEqual(["a"]);
    expect(store.size).toBe(0);
  });

  test("what is an entry and what isn't", () => {
    const ok = drink("a");
    expect([ok, undoOf(ok)].every(isQueued)).toBe(true);
    for (const v of [null, 1, "a", {}, { key: "a" }, { ...ok, owner: 1 }, { ...ok, request: null }, { ...ok, request: { ...ok.request, at: "1" } }, { ...ok, request: { kind: "repeat", at: 1, key: "b" } }, { ...ok, undo: 5 }]) expect(isQueued(v)).toBe(false);
  });
});

describe("the service worker's pass", () => {
  const run = async (items: QueuedItem[], opts: { owner?: string | null | Error; answers?: Record<string, { status: number; code?: string } | Error> } = {}) => {
    const store = new Map(items.map((i) => [i.key, i]));
    const sent: string[] = [];
    const error = await sendInBackground({
      load: async () => [...store.values()],
      remove: async (key) => void store.delete(key),
      signedIn: async () => {
        if (opts.owner instanceof Error) throw opts.owner;
        return opts.owner === undefined ? "tag" : opts.owner;
      },
      send: async (item) => {
        sent.push(item.key);
        const a = opts.answers?.[item.key] ?? { status: 201 };
        if (a instanceof Error) throw a;
        return a;
      },
      now: () => 1_000,
    }).then(
      () => null,
      (e: Error) => e.message,
    );
    return { sent, left: [...store.keys()], error };
  };
  const [a, b, c] = [drink("a", 1), drink("b", 2), drink("c", 3)];

  test("sends the signed-in account's only", async () => {
    expect(await run([a, { ...b, owner: "other" }, c])).toEqual({ sent: ["a", "c"], left: ["b"], error: null });
    expect(await run([a], { owner: null })).toEqual({ sent: [], left: ["a"], error: null });
  });
  test("one refused stays for the page to tell of, and the rest go", async () => {
    expect(await run([a, b, c], { answers: { a: { status: 422, code: "too_much" } } })).toEqual({ sent: ["a", "b", "c"], left: ["a"], error: null });
  });
  test("one deleted since goes from the queue", async () => {
    expect(await run([a], { answers: { a: { status: 410, code: "taken_back" } } })).toEqual({ sent: ["a"], left: [], error: null });
  });
  test("asks the browser to run it again: no telling who is signed in, no answer, 429, one that failed", async () => {
    expect(await run([a], { owner: new Error("outbox: 502") })).toMatchObject({ sent: [], error: "outbox: 502" });
    expect(await run([a, b], { answers: { a: new Error("Failed to fetch") } })).toMatchObject({ left: ["a", "b"], error: "Failed to fetch" });
    expect(await run([a, b], { answers: { a: { status: 429 } } })).toMatchObject({ sent: ["a"], error: "outbox: 429" });
    expect(await run([a, b], { answers: { a: { status: 500 } } })).toEqual({ sent: ["a", "b"], left: ["a"], error: "outbox: some left" });
  });
  test("signed out or in to another account meanwhile: stops, without asking for more", async () => {
    for (const answer of [{ status: 401 }, { status: 409, code: "other_account" }]) expect(await run([a, b], { answers: { a: answer } })).toEqual({ sent: ["a"], left: ["a", "b"], error: null });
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
        classify: (e, item) => outcomeOf((e as { status?: number }).status ?? null, (e as { code?: string }).code, item, w.clock.now),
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

  test("a drink deleted while its answer was lost isn't logged again by the next try", async () => {
    const w = online();
    const tag = await w.tagOf(w.alice.cookie);
    const [byId, latest, elsewhere] = [w.beer(tag, 1), w.beer(tag, 2), w.beer(tag, 3)];
    const post = (d: QueuedDrink) => w.call("POST", "/api/drinks", { ...d.request, owner: tag }) as Promise<{ id: number }>;
    await w.call("DELETE", `/api/drinks/${(await post(byId)).id}`); // the logbook's bin
    await post(latest);
    await w.call("POST", "/api/drinks/undo"); // Lisää juoma's Kumoa
    await post(elsewhere);
    w.services.drinks.undoLast(w.alice.id); // the bots'
    for (const d of [byId, latest, elsewhere]) await expect(post(d)).rejects.toMatchObject({ status: 410, code: "taken_back" });
    expect(w.alice.logged()).toEqual([]);
    // the same key of another account is another drink
    w.net.cookie = w.bob.cookie;
    await w.call("POST", "/api/drinks", byId.request);
    expect(w.bob.logged()).toHaveLength(1);
  });

  test("an undoing that gets there before its drink: the drink isn't logged when it comes", async () => {
    const w = online();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    expect(await w.call("DELETE", `/api/drinks/key/${d.key}?owner=${d.owner}`)).toMatchObject({ deleted: false });
    await expect(w.call("POST", "/api/drinks", d.request)).rejects.toMatchObject({ status: 410 });
    expect(w.alice.logged()).toEqual([]);
  });

  test("a drink logged over a week ago whose answer only comes now is still the same drink", async () => {
    const w = online();
    const d = w.beer(await w.tagOf(w.alice.cookie));
    const first = await w.call("POST", "/api/drinks", d.request);
    w.clock.now += 9 * 24 * HOUR;
    expect(await w.call("POST", "/api/drinks", d.request)).toEqual(first);
  });

  test("deleted drinks' keys are forgotten after eight days, at most 200 are kept, and they go with the account", async () => {
    const w = online();
    const { drinks, accounts } = w.services;
    const kept = () => (w.db.query("SELECT count(*) AS n FROM deleted_drink_keys").get() as { n: number }).n;
    for (let i = 0; i < 230; i++) {
      w.clock.now += 1;
      drinks.deleteByKey(w.alice.id, `made-up-key-number-${i}`);
    }
    expect(kept()).toBe(200);
    expect([drinks.wasDeleted(w.alice.id, "made-up-key-number-229"), drinks.wasDeleted(w.alice.id, "made-up-key-number-0")]).toEqual([true, false]);
    w.clock.now += 7 * 24 * HOUR;
    expect(drinks.pruneDeletedKeys()).toBe(0); // a drink may still come, dated a week back
    drinks.deleteByKey(w.bob.id, "bobs-key-number-0001");
    w.clock.now += 25 * HOUR;
    expect(drinks.pruneDeletedKeys()).toBe(200);
    accounts.delete(w.bob.id);
    expect(kept()).toBe(0);
  });

  test("the app closed at any step: after a restart each drink is logged once, and the one taken back isn't", async () => {
    let steps = 0;
    for (let dieAt = 1; ; dieAt++) {
      const w = online();
      const tag = await w.tagOf(w.alice.cookie);
      const [a, b, gone] = [w.beer(tag, 3), w.beer(tag, 2), w.beer(tag, 1)];
      const store = new Map<string, QueuedItem>([a, b, undoOf(gone)].map((i) => [i.key, i]));
      await w.call("POST", "/api/drinks", gone.request); // it had got through, its answer lost
      let step = 0;
      /** The step's effect is done or not, and the app never hears more. */
      const alive = () => (++step >= dieAt ? new Promise<never>(() => {}) : undefined);
      const send = async (i: QueuedItem) => (i.undo !== undefined ? w.call("DELETE", `/api/drinks/key/${i.undo}?owner=${i.owner}`) : w.call("POST", "/api/drinks", { ...i.request, owner: i.owner }));
      let died = true;
      const pass = createCourier({
        load: async () => (await alive(), [...store.values()]),
        send: async (i) => {
          await alive(); // before it leaves
          await send(i);
          await alive(); // the server has it, the answer not yet here
        },
        remove: async (key) => {
          await alive();
          store.delete(key);
          await alive();
        },
        classify: () => "retry",
        refused: () => {},
        delivered: () => (died = false),
        sending: () => {},
        now: () => 0,
        setTimer: () => 0,
        clearTimer: () => {},
      }).flush("start");
      while (died && step < dieAt) await Bun.sleep(0); // until it has run into the step
      if (!died) await pass;
      steps = step;
      await w.tab(store).courier.flush("start"); // the app opened again
      expect([dieAt, w.alice.logged().map((d) => d.createdAt).sort()]).toEqual([dieAt, [a.request.at, b.request.at].sort()]);
      expect(store.size).toBe(0);
      if (!died) break;
    }
    expect(steps).toBeGreaterThanOrEqual(13); // load, and four for each of three
  });

  // Everything at once, from a seed: two tabs and the service worker over one queue without a lock,
  // answers lost, requests that get there long after their sender gave up, server errors, drinks
  // taken back here and deleted elsewhere, and another account in the browser's session now and then.
  test("chaos: every drink exactly once, none that was taken back, nothing in another account's log", async () => {
    const random = (seed: number) => () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let seed = 1; seed <= 12; seed++) {
      const w = online();
      const rnd = random(seed);
      const tag = await w.tagOf(w.alice.cookie);
      const store = new Map<string, QueuedItem>();
      /** Requests their sender gave up on, not at the server yet. */
      const late: (() => Promise<unknown>)[] = [];
      let calm = false;
      const deliver = (i: QueuedItem) => (i.undo !== undefined ? w.call("DELETE", `/api/drinks/key/${i.undo}?owner=${i.owner}`) : w.call("POST", "/api/drinks", { ...i.request, owner: i.owner }));
      const send = async (i: QueuedItem) => {
        const luck = calm ? 1 : rnd();
        if (luck < 0.15) throw new TypeError("no connection");
        if (luck < 0.3) {
          const cookie = w.net.cookie;
          late.push(async () => {
            const now = w.net.cookie;
            w.net.cookie = cookie; // sent with the session of its time
            await deliver(i).catch(() => {});
            w.net.cookie = now;
          });
          throw new TypeError("no answer in time");
        }
        if (luck < 0.35) throw { status: 500 };
        await deliver(i);
        if (luck < 0.5) throw new TypeError("the answer was lost");
      };
      const load = async () => [...store.values()].sort((a, b) => a.request.at - b.request.at);
      const remove = async (key: string) => void store.delete(key);
      const refused: string[] = [];
      const tab = () =>
        createCourier({
          load,
          send,
          remove,
          classify: (e, i) => outcomeOf((e as { status?: number }).status ?? null, (e as { code?: string }).code, i, w.clock.now),
          refused: (i) => refused.push(i.key),
          delivered: () => {},
          sending: () => {},
          now: () => w.clock.now,
          setTimer: () => 0, // the test triggers the passes
          clearTimer: () => {},
        });
      const tabs = [tab(), tab()];
      const worker = () =>
        sendInBackground({
          load,
          remove,
          signedIn: async () => (w.net.cookie === w.alice.cookie ? tag : "bobs"),
          send: async (i) => {
            try {
              await send(i);
              return { status: 200 };
            } catch (e) {
              if ((e as { status?: number }).status) return e as { status: number };
              throw e;
            }
          },
          now: () => w.clock.now,
        }).catch(() => {});

      const wanted = new Map<string, QueuedDrink>();
      for (let n = 1; n <= 40; n++) {
        w.clock.now += 5_000;
        const what = rnd();
        if (what < 0.35) {
          const d = w.beer(tag, n);
          wanted.set(d.key, d);
          store.set(d.key, d);
        } else if (what < 0.45 && wanted.size) {
          const d = [...wanted.values()][Math.floor(rnd() * wanted.size)]!; // Kumoa, whether it has gone or not
          wanted.delete(d.key);
          store.delete(d.key);
          store.set(undoOf(d).key, undoOf(d));
        } else if (what < 0.52) {
          const gone = w.services.drinks.undoLast(w.alice.id); // in the bot
          for (const d of [...wanted.values()]) if (d.request.at === gone?.createdAt) wanted.delete(d.key);
        } else if (what < 0.6) w.net.cookie = w.net.cookie === w.alice.cookie ? w.bob.cookie : w.alice.cookie;
        else if (what < 0.7 && late.length) await late.splice(Math.floor(rnd() * late.length), 1)[0]!();
        else await Promise.all([tabs[0]!.flush("manual"), rnd() < 0.5 ? tabs[1]!.flush("manual") : null, rnd() < 0.5 ? worker() : null]);
      }
      calm = true;
      w.net.cookie = w.alice.cookie;
      for (const l of late) await l();
      for (let i = 0; i < 5 && store.size; i++) {
        w.clock.now += 60_000; // past the rate limit
        await tab().flush("manual");
      }
      const at = (ds: Iterable<{ createdAt: number }>) => [...ds].map((d) => d.createdAt).sort();
      expect({ seed, logged: at(w.alice.logged()), left: store.size, refused, bob: w.bob.logged().length }).toEqual({
        seed,
        logged: [...wanted.values()].map((d) => d.request.at).sort(),
        left: 0,
        refused: [],
        bob: 0,
      });
    }
  }, 20_000);
});
