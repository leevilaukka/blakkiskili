// The website's offline outbox (web/src/lib/outbox-core.ts): when it sends waiting drinks and how
// often. The request storm of 2026-12-17 (a $effect calling flush in a loop, one waiting drink sent
// thousands of times a second) is the first case: however often flush is called, a failing queue
// gets one request per backoff step.

import { describe, expect, test } from "bun:test";
import { BACKOFF_MS, backoffDelay, createCourier, type CourierDeps, type QueuedDrink, type Trigger } from "../web/src/lib/outbox-core.ts";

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
    async send(d: QueuedDrink, signal: AbortSignal) {
      requests++;
      if (mode === "down") throw new TypeError("NetworkError when attempting to fetch resource.");
      if (mode === "429") throw Object.assign(new Error("rate_limited"), { status: 429, code: "rate_limited" });
      if (mode === "refuse") throw Object.assign(new Error("invalid_time"), { status: 422, code: "invalid_time" });
      if (mode === "hang")
        return new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      if (!logged.has(d.key)) logged.set(d.key, 1); // a key already logged answers with that drink, inserting nothing
      if (mode === "lose-answer") throw new TypeError("NetworkError when attempting to fetch resource.");
    },
  };
}

function world(opts: { lock?: () => CourierDeps["lock"]; store?: Map<string, QueuedDrink>; clock?: ReturnType<typeof fakeClock>; server?: ReturnType<typeof fakeServer> } = {}) {
  const clock = opts.clock ?? fakeClock();
  const server = opts.server ?? fakeServer();
  const store = opts.store ?? new Map<string, QueuedDrink>();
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
    const store = new Map<string, QueuedDrink>([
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
    const store = new Map<string, QueuedDrink>([["a", drink("a")]]);
    const one = world({ clock, server, store });
    const two = world({ clock, server, store });
    await Promise.all([one.courier.flush("start"), two.courier.flush("start")]);
    expect(server.requests).toBe(2);
    expect(server.logged.get("a")).toBe(1);
    expect(store.size).toBe(0);
  });
});
