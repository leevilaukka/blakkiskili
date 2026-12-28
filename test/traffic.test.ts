import { afterEach, describe, expect, test } from "bun:test";
import { onDrawn, svgToPng } from "../src/lib/render.ts";
import { Load } from "../src/ops/load.ts";
import { Traffic } from "../src/ops/traffic.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
let close = () => {};
afterEach(() => close());

describe("the API's counts for the log", () => {
  function world() {
    const w = setup();
    const traffic = new Traffic();
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN, live: { tickMs: 1_000_000 }, traffic });
    close = () => app.close();
    const { id } = w.services.accounts.register(tg(1), { name: "Salainen", weight: 83, height: 187, gender: "mies" }).profile;
    const cookie = `__Host-kili=${w.services.webSessions.createSession(id, null).sessionToken}`;
    const call = (method: string, path: string, body?: unknown, as = cookie) =>
      app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie: as, origin: ORIGIN, "x-kili": "1" }, body: body === undefined ? undefined : JSON.stringify(body) }), "9.8.7.6");
    return { ...w, traffic, call, id, cookie };
  }

  test("tell a new drink, one sent again, one taken back and a refusal apart", async () => {
    const { traffic, call } = world();
    const drink = (key: string) => call("POST", "/api/drinks", { kind: "preset", id: "b33a", key });
    await drink("key-number-one-1234");
    await drink("key-number-one-1234");
    await call("DELETE", "/api/drinks/key/key-number-two-1234");
    await drink("key-number-two-1234");
    await call("GET", "/api/dashboard"); // went well: counted, not listed
    await call("GET", "/api/me", undefined, "");
    const { summary, floods } = traffic.take()!;
    expect(summary).toEqual({
      requests: 6,
      routes: { "DELETE /api/drinks/key/:key": { 200: 1 }, "GET /api/me": { 401: 1 }, "POST /api/drinks": { 200: 1, 201: 1, 410: 1 } },
      slow: {},
    });
    expect(floods).toEqual([]);
    expect(traffic.take()).toBeNull(); // from zero again
  });

  test("a page stuck sending one drink is told to the admins", async () => {
    const { traffic, call } = world();
    for (let i = 0; i < 10; i += 1) await Promise.all(Array.from({ length: 50 }, () => call("POST", "/api/drinks", { kind: "preset", id: "b33a", key: "stuck-in-a-loop-1234" })));
    const { summary, floods } = traffic.take()!;
    expect(summary.routes["POST /api/drinks"]).toEqual({ 200: 119, 201: 1, 429: 380 }); // 120 a minute, one drink
    expect(floods).toEqual([{ route: "POST /api/drinks", refused: 380 }]);
  });

  test("hold nothing about anyone: no id, name, address, key, drink or number of theirs", async () => {
    const { traffic, call, id, cookie } = world();
    await call("POST", "/api/drinks", { kind: "custom", cl: 77, percent: 6.66, key: "secret-key-12345678" });
    await call("DELETE", "/api/drinks/key/secret-key-12345678");
    await call("PUT", "/api/hangovers/2026-11-05", { rating: 99 });
    await call("GET", "/api/groups/0123456789abcdef0123456789abcdef");
    const text = JSON.stringify(traffic.take());
    expect(text).toContain("/api/groups/:group");
    const session = cookie.split("=")[1]!;
    for (const secret of [id, "Salainen", "9.8.7.6", "secret-key", "77", "6.66", "83", "187", "2026-11-05", "0123456789abcdef", session]) {
      expect(text).not.toContain(secret);
    }
  });

  test("slow answers are listed with the slowest", () => {
    const traffic = new Traffic({ slowMs: 100 });
    for (const ms of [5, 150, 420.4]) traffic.answered("GET /api/hangovers", 200, ms);
    expect(traffic.take()!.summary.slow).toEqual({ "GET /api/hangovers": { count: 2, maxMs: 420 } });
  });
});

describe("how busy the process has been, for the log", () => {
  test("percentiles are within a step of the real ones, and start from zero each time", () => {
    const load = new Load();
    for (let ms = 1; ms <= 1000; ms += 1) load.took("board", ms);
    load.took("request", 0);
    load.took("picture", 1e9); // a clock gone wrong: still one count
    const { workMs, loopMs } = load.take();
    const { n, max, p50, p95, p99 } = workMs.board!;
    expect({ n, max }).toEqual({ n: 1000, max: 1000 });
    for (const [found, real] of [[p50, 500], [p95, 950], [p99, 990]] as const) {
      expect(found).toBeGreaterThanOrEqual(real);
      expect(found).toBeLessThanOrEqual(real * 1.2);
    }
    expect(workMs.request).toEqual({ n: 1, p50: 0, p95: 0, p99: 0, max: 0 });
    expect(workMs.picture!.n).toBe(1);
    expect(loopMs).toBeUndefined();
    expect(load.take()).toEqual({ workMs: {}, counts: {} });
  });

  test("a held up event loop shows, and what an error broke off is timed too", async () => {
    const load = new Load().watchLoop();
    await Bun.sleep(100);
    expect(() =>
      load.timed("page", () => {
        for (const end = performance.now() + 150; performance.now() < end; );
        throw new Error("broken off");
      }),
    ).toThrow("broken off");
    await Bun.sleep(100);
    const { loopMs, workMs } = load.take();
    load.stop();
    expect(loopMs!.max).toBeGreaterThan(80);
    expect(loopMs!.p50).toBeLessThan(40);
    expect(workMs.page!.max).toBeGreaterThanOrEqual(150);
  });

  test("requests, boards, personal pages and pictures are timed, with nothing about whose", async () => {
    const w = setup();
    const load = new Load();
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN, load });
    onDrawn((ms) => load.took("picture", ms));
    close = () => {
      app.close();
      onDrawn(undefined);
    };
    const { id } = w.services.accounts.register(tg(1), { name: "Salainen", weight: 83, height: 187, gender: "mies" }).profile;
    w.services.groups.join(id, -1, "Salaseura");
    const cookie = `__Host-kili=${w.services.webSessions.createSession(id, null).sessionToken}`;
    for (const path of ["/api/dashboard", `/api/groups/${w.services.groups.groupIdsOf(id)[0]}`]) expect((await app(new Request(`${ORIGIN}${path}`, { headers: { cookie } }))).status).toBe(200);
    await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', 1);
    const taken = load.take();
    expect(Object.entries(taken.workMs).map(([what, t]) => [what, t.n]).sort()).toEqual([["board", 1], ["page", 1], ["picture", 1], ["request", 2]]);
    expect(JSON.stringify(taken)).not.toMatch(/Sala|[0-9a-f]{16}/);
  });
});
