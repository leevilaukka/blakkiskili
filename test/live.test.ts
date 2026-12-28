import { afterEach, describe, expect, test } from "bun:test";
import { CAST_IDLE_MS } from "../src/services/screens.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { ChangeBus } from "../src/services/changebus.ts";
import { Hub } from "../src/server/sse.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ORIGIN = "https://kili.test";

describe("ChangeBus", () => {
  test("delivers to listeners, stops after unsubscribe, survives a throwing listener", () => {
    const bus = new ChangeBus();
    const seen: string[] = [];
    const off = bus.subscribe((c) => seen.push(`a:${c.accountId}`));
    bus.subscribe(() => {
      throw new Error("boom");
    });
    bus.subscribe((c) => seen.push(`c:${c.accountId}`));
    const log = console.error;
    console.error = () => {};
    bus.emit({ accountId: "x" });
    off();
    bus.emit({ accountId: "y" });
    console.error = log;
    expect(seen).toEqual(["a:x", "c:x", "c:y"]);
  });

  test("services announce every change to an account", () => {
    const { services } = setup();
    const a = services.accounts.register(tg(1), { name: "a", weight: 70, height: 170, gender: "mies" }).profile;
    const seen: (string | undefined)[] = [];
    services.bus.subscribe((c) => seen.push(c.accountId));
    const d = services.drinks.add(a.id, 10_000, "x");
    services.drinks.undoLast(a.id);
    services.drinks.add(a.id, 10_000, "y");
    services.drinks.delete(a.id, services.drinks.last(a.id)!.id);
    services.drinks.delete(a.id, 999_999); // nothing deleted, nothing announced
    services.accounts.updateWeight(a.id, 71);
    services.accounts.updateChartName(a.id, "username");
    services.groups.join(a.id, -100);
    services.groups.leave(a.id, -100);
    services.accounts.delete(a.id);
    expect(d.id).toBeGreaterThan(0);
    expect(seen).toHaveLength(9);
    expect(seen.every((id) => id === a.id)).toBe(true);
  });
});

describe("Hub", () => {
  function hub(over: Partial<ConstructorParameters<typeof Hub>[0]> = {}) {
    const bus = new ChangeBus();
    let version = 0;
    const h = new Hub({
      bus,
      tickMs: 1_000_000,
      minGapMs: 20,
      render: (channel) => (channel === "gone" ? null : { channel, version: ++version }),
      channelsFor: (c, watched) => (c.accountId ? watched.filter((w) => w === `u:${c.accountId}`) : []),
      ...over,
    });
    return { bus, h };
  }
  test("a change that reaches many channels lets other work go in between, and each gets the newest data", async () => {
    let version = 0;
    const got = new Map<string, number[]>();
    const { bus, h } = hub({
      channelsFor: (_, watched) => [...watched],
      render: (channel) => {
        for (const end = performance.now() + 3; performance.now() < end; );
        return { channel, version };
      },
    });
    for (let i = 0; i < 30; i += 1) {
      const channel = `g:${i}`;
      got.set(channel, []);
      h.subscribe(channel, channel, (t) => void got.get(channel)!.push(parse(t).data.version));
    }
    await Bun.sleep(30);
    let turns = 0;
    let longest = 0;
    let last = performance.now();
    const other = setInterval(() => {
      turns += 1;
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    version = 1;
    bus.emit({ accountId: "x" });
    await Bun.sleep(45); // in the middle of the round
    version = 2;
    bus.emit({ accountId: "x" });
    await Bun.sleep(400);
    clearInterval(other);
    h.close();
    expect(turns).toBeGreaterThan(5);
    expect(longest).toBeLessThan(80); // all 30 in one go would be 90 or more
    for (const versions of got.values()) {
      expect(versions[0]).toBe(0);
      expect(versions.at(-1)).toBe(2);
      expect(versions.length).toBeLessThanOrEqual(3);
    }
  });

  const parse = (text: string) => ({ event: /event: (\w+)/.exec(text)?.[1], data: JSON.parse(/data: (.*)/.exec(text)![1]!) });

  test("sends the current data first, then again when the channel changes", async () => {
    const { bus, h } = hub();
    const got: string[] = [];
    h.subscribe("u:1", "1", (t) => got.push(t));
    expect(parse(got[0]!)).toEqual({ event: "update", data: { channel: "u:1", version: 1 } });
    bus.emit({ accountId: "1" });
    await sleep(60);
    expect(got).toHaveLength(2);
    expect(parse(got[1]!).data.version).toBe(2);
    h.close();
  });

  test("changes elsewhere do not wake this channel", async () => {
    const { bus, h } = hub();
    const got: string[] = [];
    h.subscribe("u:1", "1", (t) => got.push(t));
    bus.emit({ accountId: "2" });
    await sleep(60);
    expect(got).toHaveLength(1);
    h.close();
  });

  test("a burst of changes becomes one push, rendered once for all viewers", async () => {
    let renders = 0;
    const { bus, h } = hub({ render: () => ({ n: ++renders }) });
    const a: string[] = [];
    const b: string[] = [];
    h.subscribe("u:1", "1", (t) => a.push(t));
    h.subscribe("u:1", "2", (t) => b.push(t)); // second viewer of the same channel
    expect(renders).toBe(2); // each newcomer gets the current data
    for (let i = 0; i < 20; i += 1) bus.emit({ accountId: "1" });
    await sleep(80);
    expect(renders).toBe(3); // 20 changes, one render
    expect(a.at(-1)).toBe(b.at(-1)); // the same text goes to everyone
    h.close();
  });

  test("after a big push the next change waits longer, but not past a tick", async () => {
    const big = "x".repeat(20_000); // 200 ms at 100 kB a second
    for (const [tickMs, atLeast] of [[1_000_000, 150], [60, 0]] as const) {
      const { bus, h } = hub({ render: () => ({ big }), tickMs });
      const at: number[] = [];
      h.subscribe("u:1", "1", () => at.push(Date.now()));
      bus.emit({ accountId: "1" });
      await sleep(100);
      expect(at.length > 1).toBe(atLeast === 0);
      await sleep(250);
      expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(atLeast);
      h.close();
    }
  });

  test("viewers of one channel get the form each asked for, from one render", async () => {
    let renders = 0;
    const encoded: string[] = [];
    const { bus, h } = hub({ render: () => ({ n: ++renders }), encode: (d, form) => (encoded.push(form), { text: JSON.stringify({ ...(d as object), form }) }) });
    const got: Record<string, string[]> = { plain: [], small: [], small2: [] };
    h.subscribe("u:1", "1", (t) => got.plain!.push(t));
    h.subscribe("u:1", "2", (t) => got.small!.push(t), undefined, undefined, "packed");
    h.subscribe("u:1", "3", (t) => got.small2!.push(t), undefined, undefined, "packed");
    encoded.length = 0;
    bus.emit({ accountId: "1" });
    await sleep(60);
    expect(renders).toBe(4); // three newcomers, one push
    expect(encoded.sort()).toEqual(["packed", "plain"]);
    expect(parse(got.plain!.at(-1)!).data).toEqual({ n: 4, form: "plain" });
    expect(parse(got.small!.at(-1)!).data).toEqual({ n: 4, form: "packed" });
    expect(got.small2!.at(-1)).toBe(got.small!.at(-1)!);
    h.close();
  });

  test("a viewer that isn't taking its updates gets none queued, and the newest when it catches up", async () => {
    const { bus, h } = hub();
    const slow: string[] = [];
    const ok: string[] = [];
    let stalled = false;
    const sub = h.subscribe("u:1", "1", (t, last) => (stalled && !last ? false : void slow.push(t)))!;
    h.subscribe("u:1", "2", (t) => void ok.push(t));
    sub.drained(); // nothing skipped: nothing sent again
    expect(slow).toHaveLength(1);

    stalled = true;
    for (let i = 0; i < 3; i += 1) {
      bus.emit({ accountId: "1" });
      await sleep(40);
    }
    expect(slow).toHaveLength(1);
    expect(ok).toHaveLength(4); // the others aren't held up

    stalled = false;
    sub.drained();
    sub.drained();
    expect(slow).toHaveLength(2); // once, with what is true now
    expect(parse(slow[1]!).data.version).toBeGreaterThan(parse(ok[3]!).data.version);

    stalled = true;
    h.endOwner("1");
    expect(slow.at(-1)).toContain("event: end"); // the goodbye goes regardless
    bus.emit({ accountId: "1" });
    sub.drained(); // gone: nothing more
    expect(slow).toHaveLength(3);
    h.close();
  });

  test("what is written builds on what went to that viewer last, never on what it wasn't sent", async () => {
    let n = 0;
    let fail = false;
    const { bus, h } = hub({
      render: () => ({ n: ++n }),
      encode: (d, _form, sent) => {
        if (fail) throw new Error("boom");
        return { text: JSON.stringify([(sent as number | undefined) ?? null, (d as { n: number }).n]), sent: (d as { n: number }).n };
      },
    });
    const got: Record<"steady" | "slow", string[]> = { steady: [], slow: [] };
    let stalled = false;
    const push = async () => (bus.emit({ accountId: "1" }), await sleep(40));
    h.subscribe("u:1", "1", (t) => void got.steady.push(t), undefined, undefined, "changes");
    const slow = h.subscribe("u:1", "2", (t) => (stalled ? false : void got.slow.push(t)), undefined, undefined, "changes")!;
    await push();
    stalled = true;
    await push();
    await push();
    stalled = false;
    slow.drained();
    const log = console.error;
    console.error = () => {};
    fail = true;
    await push();
    console.error = log;
    fail = false;
    await push();
    const read = (list: string[]) => list.filter((t) => t.startsWith("event")).map((t) => parse(t).data);
    expect(read(got.steady)).toEqual([[null, 1], [1, 3], [3, 4], [4, 5], [5, 8]]);
    expect(read(got.slow)).toEqual([[null, 2], [2, 3], [3, 6], [6, 8]]);
    h.close();
  });

  test("a tick lets other work in between channels, and still reaches every one", async () => {
    let renders = 0;
    let ticking = false;
    let rendersWhenOthersRan = 0;
    const { h } = hub({
      tickMs: 60,
      render: () => {
        if (ticking && ++renders === 1) setImmediate(() => (rendersWhenOthersRan = renders));
        for (const end = performance.now() + 4; performance.now() < end; );
        return {};
      },
    });
    const got = new Map<string, number>();
    for (let i = 0; i < 12; i += 1) h.subscribe(`u:${i}`, String(i), () => got.set(`${i}`, (got.get(`${i}`) ?? 0) + 1));
    ticking = true;
    await sleep(250);
    expect(rendersWhenOthersRan).toBeGreaterThan(0);
    expect(rendersWhenOthersRan).toBeLessThan(12);
    expect([...got.values()].every((n) => n >= 2)).toBe(true);
    h.close();
  });

  test("a viewer stalled for long loses its place without a goodbye; one that caught up keeps it", async () => {
    const { h } = hub({ tickMs: 20, stallMs: 100, maxTotal: 3 });
    const got: Record<string, string[]> = { dead: [], back: [], ok: [] };
    let closed = 0;
    const stalled = { dead: false, back: false };
    h.subscribe("u:1", "1", (t) => (stalled.dead ? false : void got.dead!.push(t)), () => void (closed += 1));
    const back = h.subscribe("u:1", "2", (t) => (stalled.back ? false : void got.back!.push(t)))!;
    h.subscribe("u:1", "3", (t) => void got.ok!.push(t));
    expect(h.hasRoom("4")).toBe(false);
    stalled.dead = stalled.back = true;
    await sleep(50);
    expect(h.viewers).toBe(3); // a short stall is forgiven
    stalled.back = false;
    back.drained();
    await sleep(150);
    expect(h.viewers).toBe(2);
    expect(closed).toBe(1);
    expect(got.dead!.join("")).not.toContain("event: end"); // its page may reconnect
    expect(h.hasRoom("4")).toBe(true);
    const n = got.back!.length;
    await sleep(50);
    expect(got.back!.length).toBeGreaterThan(n);
    h.close();
  });

  test("ticks while somebody watches, and stops when nobody does", async () => {
    const { h } = hub({ tickMs: 30 });
    const got: string[] = [];
    const stop = h.subscribe("u:1", "1", (t) => got.push(t))!;
    await sleep(110);
    expect(got.length).toBeGreaterThanOrEqual(3);
    stop();
    const n = got.length;
    await sleep(100);
    expect(got).toHaveLength(n);
    expect(h.viewers).toBe(0);
    h.close();
  });

  test("sends a keepalive comment to every viewer while anyone watches, and stops after", async () => {
    const { h } = hub({ keepAliveMs: 25 });
    const a: string[] = [];
    const b: string[] = [];
    const stop = h.subscribe("u:1", "1", (t) => a.push(t))!;
    h.subscribe("u:2", "2", (t) => b.push(t));
    await sleep(90);
    for (const got of [a, b]) {
      const comments = got.filter((t) => t === ": keepalive\n\n");
      expect(comments.length).toBeGreaterThanOrEqual(2);
      expect(got.some((t) => t.startsWith("event: update"))).toBe(true); // the initial data is still there
    }
    stop();
    const n = a.length;
    await sleep(70);
    expect(a).toHaveLength(n); // gone viewers get nothing
    h.close();
  });

  test("limits per owner and in total, freed when a viewer leaves", () => {
    const { h } = hub({ maxPerOwner: 2, maxTotal: 3 });
    const stops = [h.subscribe("u:1", "a", () => {}), h.subscribe("u:1", "a", () => {})];
    expect(h.subscribe("u:1", "a", () => {})).toBeNull(); // owner a is full
    expect(h.subscribe("u:2", "b", () => {})).not.toBeNull();
    expect(h.subscribe("u:3", "c", () => {})).toBeNull(); // 3 in total
    stops[0]!();
    expect(h.subscribe("u:3", "c", () => {})).not.toBeNull();
    h.close();
  });

  test("a channel that no longer exists is announced as ended", () => {
    const { h } = hub();
    const got: string[] = [];
    h.subscribe("gone", "1", (t) => got.push(t));
    expect(got[0]).toContain("event: end");
    h.close();
  });

  test("a viewer whose connection died is dropped without hurting the others", async () => {
    const { bus, h } = hub();
    const ok: string[] = [];
    h.subscribe("u:1", "1", () => {});
    h.subscribe("u:1", "2", (t) => ok.push(t));
    expect(h.viewers).toBe(2);
    // second subscribe's first delivery succeeded; now make the first viewer throw on the next push
    const dead = hub();
    let calls = 0;
    dead.h.subscribe("u:1", "1", () => {
      if (++calls > 1) throw new Error("closed");
    });
    dead.h.subscribe("u:1", "2", (t) => ok.push(t));
    dead.bus.emit({ accountId: "1" });
    await sleep(60);
    expect(dead.h.viewers).toBe(1);
    expect(ok.length).toBeGreaterThanOrEqual(2);
    bus.emit({ accountId: "1" });
    h.close();
    dead.h.close();
  });
});

describe("GET /api/events", () => {
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  function world(live = { tickMs: 1_000_000, minGapMs: 10 }) {
    const w = setup();
    const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN, live });
    apps.push(app);
    const cookie = `__Host-kili=${w.services.webSessions.createSession(alice.id, null).sessionToken}`;
    const open = (c = cookie) => app(new Request(`${ORIGIN}/api/events`, { headers: { cookie: c } }), "1.1.1.1");
    return { ...w, alice, app, cookie, open };
  }

  /** Reads server-sent events from a response body. */
  function reader(res: Response) {
    const r = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    return {
      async next(timeoutMs = 500): Promise<{ event: string; data: any } | null> {
        for (;;) {
          const end = buf.indexOf("\n\n");
          if (end >= 0) {
            const raw = buf.slice(0, end);
            buf = buf.slice(end + 2);
            return { event: /event: (\w+)/.exec(raw)![1]!, data: JSON.parse(/data: (.*)/.exec(raw)![1]!) };
          }
          const chunk = await Promise.race([r.read(), sleep(timeoutMs).then(() => null)]);
          if (chunk === null) return null;
          if (chunk.done) return null;
          buf += dec.decode(chunk.value);
        }
      },
      cancel: () => r.cancel(),
    };
  }

  test("needs a session", async () => {
    const { open } = world();
    expect((await open("__Host-kili=nope")).status).toBe(401);
  });

  test("streams the dashboard, then a new one whenever the account changes, from any source", async () => {
    const { open, services, alice, clock } = world();
    const res = await open();
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const events = reader(res);

    const first = await events.next();
    expect(first?.event).toBe("update");
    expect(first!.data.me.name).toBe("alice");
    expect(first!.data.session.drinks).toHaveLength(0);

    // A drink logged through the services, as the bot does, reaches the open page.
    services.drinks.add(alice.id, findPreset("b33a")!.mg, "bot beer", { kcal: 100, at: clock.now - 10 * 60_000 });
    const second = await events.next();
    expect(second!.data.session.drinks.map((d: any) => d.description)).toEqual(["bot beer"]);
    expect(second!.data.permille).toBeGreaterThan(0);

    services.accounts.updateChartName(alice.id, "username");
    expect((await events.next())!.data.me.chartLabel).toBe("alice");
    await events.cancel();
  });

  test("nobody else's changes arrive", async () => {
    const { open, services } = world();
    const bob = services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
    const events = reader(await open());
    await events.next();
    services.drinks.add(bob.id, 20_000, "bob's");
    expect(await events.next(150)).toBeNull();
    await events.cancel();
  });

  test("keeps updating with the clock when nothing is logged", async () => {
    const { open, services, alice, clock } = world({ tickMs: 30, minGapMs: 10 });
    services.drinks.add(alice.id, findPreset("b50")!.mg, "beer", { at: clock.now - 10 * 60_000 });
    const events = reader(await open());
    const first = (await events.next())!.data.permille;
    expect(first).toBeGreaterThan(0.2);
    clock.now += 3 * 60 * 60_000; // three hours pass with nothing logged
    const later = (await events.next())!.data.permille;
    expect(later).toBe(0);
    await events.cancel();
  });

  test("a TV following a cast keeps its link; ending the cast ends the stream", async () => {
    const { app, services, alice, clock } = world({ tickMs: 30, minGapMs: 10 });
    const { token } = services.screens.create({ accountId: alice.id }, alice.id, undefined, { cast: true }) as { token: string };
    const { hash } = services.screens.authenticate(token)!;
    const tv = reader(await app(new Request(`${ORIGIN}/api/screen/events`, { headers: { authorization: `Bearer ${token}` } })));
    await tv.next();
    for (let i = 0; i < 4; i += 1) {
      clock.now += CAST_IDLE_MS - 60_000;
      while ((await tv.next())!.data.now !== clock.now); // sent at a tick after the clock moved
      expect(services.screens.endIdleCasts()).toBe(0);
    }
    expect(services.screens.endCast(hash)).toBe(true);
    let last = await tv.next();
    while (last?.event === "update") last = await tv.next();
    expect(last?.event).toBe("end");
    await tv.cancel();
  });

  test("an account deleted while watching ends the stream", async () => {
    const { open, services, alice } = world();
    const events = reader(await open());
    await events.next();
    services.accounts.delete(alice.id);
    expect((await events.next())?.event).toBe("end");
    await events.cancel();
  });

  test("a member taken out of a group gets nothing more of it, and a screen link revoked likewise: their places are freed", async () => {
    const { app, services, alice, cookie } = world();
    const bob = services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
    for (const id of [alice.id, bob.id]) services.groups.join(id, -100, "Ryhmä");
    const [groupId] = services.groups.groupIdsOf(alice.id);
    const { token } = services.screens.create({ groupId: groupId! }, bob.id) as { token: string };
    const page = reader(await app(new Request(`${ORIGIN}/api/groups/${groupId}/events`, { headers: { cookie } })));
    const tv = reader(await app(new Request(`${ORIGIN}/api/screen/events`, { headers: { authorization: `Bearer ${token}` } })));
    expect((await page.next())?.data.members).toHaveLength(2);
    await tv.next();
    services.groups.leaveGroup(alice.id, groupId!);
    services.drinks.add(bob.id, 12_000, "after alice left");
    expect((await page.next())?.event).toBe("end");
    expect(await page.next(100)).toBeNull();
    expect((await tv.next())?.event).toBe("update");
    services.screens.revoke({ groupId: groupId! }, services.screens.list({ groupId: groupId! })[0]!.ref);
    let last = await tv.next();
    while (last?.event === "update") last = await tv.next();
    expect(last?.event).toBe("end");
    expect(app.viewers()).toBe(0); // though neither closed its end
  });

  test("logging out everywhere ends the account's open streams", async () => {
    const { open, app, cookie } = world();
    const a = reader(await open());
    const b = reader(await open());
    await a.next();
    await b.next();
    expect(app.viewers()).toBe(2);
    const out = await app(
      new Request(`${ORIGIN}/api/auth/logout-all`, { method: "POST", headers: { cookie, origin: ORIGIN, "x-kili": "1" }, body: "{}" }),
      "1.1.1.1",
    );
    expect(out.status).toBe(200);
    expect((await a.next())?.event).toBe("end");
    expect((await b.next())?.event).toBe("end");
    expect(await a.next()).toBeNull(); // closed by the server
    expect(app.viewers()).toBe(0);
    expect((await open()).status).toBe(401);
  });

  test("signing out ends that browser's open streams, not the account's others", async () => {
    const { open, app, cookie, services, alice } = world();
    const phone = `__Host-kili=${services.webSessions.createSession(alice.id, null).sessionToken}`;
    const here = reader(await open());
    const there = reader(await open(phone));
    await here.next();
    await there.next();
    const out = await app(
      new Request(`${ORIGIN}/api/auth/logout`, { method: "POST", headers: { cookie, origin: ORIGIN, "x-kili": "1" }, body: "{}" }),
      "1.1.1.1",
    );
    expect(out.status).toBe(200);
    expect((await here.next())?.event).toBe("end");
    expect(await here.next()).toBeNull(); // closed by the server
    expect(app.viewers()).toBe(1);
    services.drinks.add(alice.id, 12_000, "still here");
    expect((await there.next())?.event).toBe("update");
    await there.cancel();
  });

  test("a stream ends at the next tick once its session has expired or was revoked elsewhere", async () => {
    const { open, app, cookie, clock } = world({ tickMs: 30, minGapMs: 10 });
    const events = reader(await open());
    await events.next();
    clock.now += 31 * 24 * 60 * 60_000; // past the 30-day session
    let last = await events.next();
    while (last?.event === "update") last = await events.next();
    expect(last?.event).toBe("end");
    expect(app.viewers()).toBe(0);
    expect((await open(cookie)).status).toBe(401);
  });

  test("a suspended account's streams end at the next tick, and it gets no new one", async () => {
    const { services, alice, open } = world({ tickMs: 30, minGapMs: 10 });
    const events = reader(await open());
    expect((await events.next())?.event).toBe("update");
    services.restrictions.set(alice.id, "all", null);
    let last = await events.next();
    for (let i = 0; last?.event === "update" && i < 5; i++) last = await events.next();
    expect(last?.event).toBe("end");
    services.drinks.add(alice.id, 12_000, "Olut");
    expect(await events.next(100)).toBeNull();
    expect((await open()).status).toBe(403);
    // a lesser restriction doesn't
    services.restrictions.lift(alice.id, "all");
    services.restrictions.set(alice.id, "products", null);
    const again = reader(await open());
    for (let i = 0; i < 4; i++) expect((await again.next())?.event).toBe("update");
    await again.cancel();
  });

  test("limits the streams per account and frees them when the page goes away", async () => {
    const { open, app } = world({ tickMs: 1_000_000, minGapMs: 10, maxPerOwner: 2 } as any);
    const a = reader(await open());
    const b = reader(await open());
    await a.next();
    expect(app.viewers()).toBe(2);
    expect((await open()).status).toBe(429);
    await a.cancel();
    await sleep(20);
    expect(app.viewers()).toBe(1);
    expect((await open()).status).toBe(200);
    await b.cancel();
  });
});
