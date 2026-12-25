import { afterEach, describe, expect, test } from "bun:test";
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
