// Personal API tokens: making and deleting them (Settings), and what they read (/api/v1).

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { GrammyError } from "grammy";
import type { ApiTokenItem } from "../shared/api.ts";
import { tellApiToken } from "../src/bot/loginnotice.ts";
import { runTokenExpiryJob } from "../src/bot/tokenexpiry.ts";
import { migrate } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { MAX_API_TOKENS } from "../src/services/apitokens.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import { Products } from "../src/services/products.ts";
import { catalogJson } from "./fixtures.ts";
import { serveTestApp, setup, TEST_SECRET, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

function world() {
  const products = new Products();
  products.load(catalogJson());
  const asked: string[] = [];
  const worker = { status: 404, id: "" };
  const barcodes = new Barcodes({
    url: "https://worker.test",
    fetch: (async (url: string) => (asked.push(url), new Response(JSON.stringify({ id: worker.id }), { status: worker.status }))) as unknown as typeof fetch,
  });
  const w = setup(undefined, [], products, barcodes);
  const person = (n: number, name: string) => w.services.accounts.register(tg(n), { name, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = person(1, "alice");
  const bob = person(2, "bob");
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
  closing.push(app.close);
  const answer = async (res: Response) => ({ status: res.status, headers: res.headers, data: (await res.json()) as any });
  /** As the site, signed in. */
  const browser = (accountId: string) => {
    const cookie = `__Host-kili=${w.services.webSessions.createSession(accountId, w.services.identities.list(accountId)[0]!.id).sessionToken}`;
    return async (method: string, path: string, body?: unknown) =>
      answer(await app(new Request(ORIGIN + path, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1" }, body: body === undefined ? undefined : JSON.stringify(body) })));
  };
  /** As a script. */
  const script = async (path: string, token?: string, ip?: string) => answer(await app(new Request(ORIGIN + path, { headers: token ? { authorization: `Bearer ${token}` } : {} }), ip));
  const token = (accountId: string, days: 30 | 90 | 365 = 30, canLog = false, canEditFavorites = false) => {
    const made = w.services.apiTokens.create(accountId, "Skripti", days, { canLog, canEditFavorites });
    if (made === "limit") throw new Error("limit");
    return made.token;
  };
  /** A script changing something: no origin, no cookie. */
  const send = async (method: string, path: string, token: string, body?: unknown) =>
    answer(await app(new Request(ORIGIN + path, { method, headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })));
  const log = (token: string, body: unknown) => send("POST", "/api/v1/drinks", token, body);
  return { ...w, alice, bob, app, browser, script, token, log, send, asked, worker };
}

describe("counting the API's use", () => {
  test("by day and route, without whose; a wrong token isn't use", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const reads = () => w.db.query("SELECT day, route, outcome, uses FROM api_usage ORDER BY day, route, outcome").all();
    await w.script("/api/v1/estimate", token);
    await w.script("/api/v1/estimate", token);
    await w.script("/api/v1/estimate");
    await w.script("/api/v1/estimate", `kili_${"a".repeat(43)}`);
    await w.log(token, { cl: 33, percent: 4.7 });
    await w.log(token, { cl: 0, percent: 4.7 });
    await w.send("DELETE", "/api/v1/drinks/key/avain-jota-ei-ole", token);
    await w.browser(w.alice.id)("GET", "/api/me"); // the site's own
    expect(reads()).toEqual([]); // reads don't each write
    w.services.stats.flushApiUsage();
    w.services.stats.flushApiUsage();
    const day = (reads()[0] as { day: string }).day;
    expect(day).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(reads()).toEqual([
      { day, route: "DELETE /drinks/key/:key", outcome: "ok", uses: 1 },
      { day, route: "GET /estimate", outcome: "ok", uses: 2 },
      { day, route: "POST /drinks", outcome: "ok", uses: 1 },
      { day, route: "POST /drinks", outcome: "refused", uses: 1 },
    ]);
  });

  test("the admins' numbers: 7 and 30 days, all time, and how many accounts", async () => {
    const w = world();
    w.token(w.bob.id); // never used
    const token = w.token(w.alice.id, 90);
    await w.script("/api/v1/estimate", token);
    w.clock.now += 31 * DAY_MS;
    expect(w.services.stats.apiUsage()).toMatchObject({ tokens: 1, active30: 0, rows: [{ route: "GET /estimate", total: 1, last30: 0, last7: 0, refused30: 0 }] });
    await w.script("/api/v1/estimate", token);
    w.clock.now += 10 * DAY_MS;
    await w.script("/api/v1/drinks", token);
    const usage = w.services.stats.apiUsage();
    expect(usage).toMatchObject({ tokens: 1, active1: 1, active7: 1, active30: 1 });
    expect(usage.rows).toEqual([
      { route: "GET /estimate", total: 2, last30: 1, last7: 0, refused30: 0 },
      { route: "GET /drinks", total: 1, last30: 1, last7: 1, refused30: 0 },
    ]);
    const daily = w.services.stats.trends(w.clock.now - 29 * DAY_MS).daily.counts.api;
    expect(daily).toHaveLength(30);
    expect(daily.filter(Boolean)).toEqual([1, 1]);
    expect(daily.at(-1)).toBe(1);
  });
});

describe("a token about to expire", () => {
  /** A chat that takes messages, or fails as `fail.now` says. */
  function chat() {
    const sent: string[] = [];
    const fail: { now: Error | null } = { now: null };
    const api = {
      sendMessage: async (to: number, text: string) => {
        if (fail.now) throw fail.now;
        sent.push(`${to} ${text}`);
      },
    } as never;
    return { api, sent, fail };
  }
  const noSleep = async () => {};
  const none = { warned: 0, undeliverable: 0, failed: 0 };

  test("its owner is told once, in the last week, if it has been used", async () => {
    const w = world();
    const { api, sent } = chat();
    const run = () => runTokenExpiryJob({ api, services: w.services }, noSleep);
    const made = w.services.apiTokens.create(w.alice.id, "<b>Koti", 30);
    if (made === "limit") throw new Error("limit");
    w.token(w.bob.id); // never used: nothing stops working
    await w.script("/api/v1/estimate", made.token);
    w.clock.now += 23 * DAY_MS - 1;
    expect(await run()).toEqual(none);
    w.clock.now += 1;
    expect(await run()).toEqual({ ...none, warned: 1 });
    expect(await run()).toEqual(none);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toStartWith("1 🔑 API-avaimesi <b>&lt;b&gt;Koti</b> vanhenee ");
    expect(sent[0]).not.toContain("{");
  });

  test("a passing error is tried again, someone nothing can reach isn't", async () => {
    const w = world();
    const { api, sent, fail } = chat();
    const run = () => runTokenExpiryJob({ api, services: w.services }, noSleep);
    await w.script("/api/v1/estimate", w.token(w.alice.id));
    w.clock.now += 25 * DAY_MS;
    fail.now = new Error("network");
    expect(await run()).toEqual({ ...none, failed: 1 });
    fail.now = null;
    expect(await run()).toEqual({ ...none, warned: 1 });

    await w.script("/api/v1/estimate", w.token(w.bob.id));
    w.clock.now += 25 * DAY_MS;
    fail.now = new GrammyError("x", { ok: false, error_code: 403, description: "blocked" }, "sendMessage", {});
    expect(await run()).toEqual({ ...none, undeliverable: 1 });
    fail.now = null;
    expect(await run()).toEqual(none);
    expect(sent).toHaveLength(1);
  });

  test("nobody is told of one that is deleted or has expired, and a suspended account only once it may use it again", async () => {
    const w = world();
    const { api, sent } = chat();
    const run = () => runTokenExpiryJob({ api, services: w.services }, noSleep);
    await w.script("/api/v1/estimate", w.token(w.alice.id));
    await w.script("/api/v1/estimate", w.token(w.bob.id));
    w.clock.now += 25 * DAY_MS;
    w.services.apiTokens.revokeAll(w.bob.id);
    w.services.restrictions.set(w.alice.id, "all", w.clock.now + DAY_MS);
    expect(await run()).toEqual(none);
    w.clock.now += DAY_MS + 1;
    expect(await run()).toEqual({ ...none, warned: 1 });
    await w.script("/api/v1/estimate", w.token(w.bob.id));
    w.clock.now += 30 * DAY_MS;
    expect(await run()).toEqual(none);
    expect(sent).toHaveLength(1);
  });

  test("an expired one opens nothing but stays listed for 30 days", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    w.clock.now += 30 * DAY_MS;
    expect((await w.script("/api/v1/estimate", token)).status).toBe(401);
    expect(w.services.apiTokens.prune()).toBe(0);
    const [item] = (await w.browser(w.alice.id)("GET", "/api/account/tokens")).data.tokens as ApiTokenItem[];
    expect(item).toMatchObject({ name: "Skripti", expiresAt: w.clock.now });
    w.clock.now += 30 * DAY_MS;
    expect(w.services.apiTokens.list(w.alice.id)).toEqual([]);
    expect(w.services.apiTokens.prune()).toBe(1);
  });
});

describe("making and deleting tokens", () => {
  test("the token is told once, stored only as a hash and with its name encrypted, and listed without it", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const made = await site("POST", "/api/account/tokens", { name: "  Koti\nnäyttö ", days: 90, canLog: false });
    expect(made.status).toBe(201);
    const { token, item } = made.data as { token: string; item: ApiTokenItem };
    expect(token).toMatch(/^kili_[\w-]{43}$/);
    expect(item).toEqual({ ref: expect.stringMatching(/^[0-9a-f]{16}$/), name: "Koti näyttö", canReadDrinks: true, canLog: false, canEditFavorites: false, canAddProducts: false, createdAt: w.clock.now, expiresAt: w.clock.now + 90 * DAY_MS, lastUsedAt: null });
    const listed = await site("GET", "/api/account/tokens");
    expect(listed.data).toEqual({ tokens: [item] });
    const row = JSON.stringify(w.db.query("SELECT * FROM api_tokens").all());
    expect(row).not.toContain(token.slice(5));
    expect(row).not.toContain("näyttö");

    expect((await w.script("/api/v1/estimate", token)).status).toBe(200);
    expect((await site("DELETE", `/api/account/tokens/${item.ref}`)).status).toBe(200);
    expect((await w.script("/api/v1/estimate", token)).status).toBe(401);
    expect((await site("DELETE", `/api/account/tokens/${item.ref}`)).status).toBe(404);
  });

  test("bad names and lengths are refused, and so is one too many", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const make = async (body: unknown) => {
      const { status, data } = await site("POST", "/api/account/tokens", body);
      return `${status} ${data.error ?? "ok"}`;
    };
    expect(await make({ name: " ", days: 30, canLog: false })).toBe("422 invalid_name");
    expect(await make({ name: "x".repeat(41), days: 30, canLog: false })).toBe("422 invalid_name");
    for (const days of [0, 31, 3650, "30", null]) expect(await make({ name: "x", days, canLog: false })).toBe("400 bad_request");
    for (let i = 0; i < MAX_API_TOKENS; i += 1) w.token(w.alice.id);
    expect(await make({ name: "x", days: 30, canLog: false })).toBe("409 too_many_tokens");
    // expired ones don't count
    w.clock.now += 30 * DAY_MS;
    expect(await w.browser(w.alice.id)("POST", "/api/account/tokens", { name: "x", days: 30, canLog: false })).toMatchObject({ status: 201 });
  });

  test("making one needs a recent sign-in or confirmation, deleting doesn't", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    w.token(w.alice.id);
    w.clock.now += 11 * MINUTE_MS;
    expect(await site("POST", "/api/account/tokens", { name: "x", days: 30, canLog: false })).toMatchObject({ status: 403, data: { error: "confirm_needed" } });
    const [item] = w.services.apiTokens.list(w.alice.id);
    expect((await site("DELETE", `/api/account/tokens/${item!.ref}`)).status).toBe(200);
  });

  test("signing out everywhere and deleting the account end them; others' stay", async () => {
    const w = world();
    const [first, bobs] = [w.token(w.alice.id), w.token(w.bob.id)];
    expect((await w.browser(w.alice.id)("POST", "/api/auth/logout-all")).status).toBe(200);
    expect((await w.script("/api/v1/estimate", first)).status).toBe(401);
    const second = w.token(w.alice.id);
    expect((await w.script("/api/v1/estimate", second)).status).toBe(200);
    w.services.accounts.delete(w.alice.id);
    expect((await w.script("/api/v1/estimate", second)).status).toBe(401);
    expect((await w.script("/api/v1/estimate", bobs)).status).toBe(200);
  });

  test("the owner is told, by the name they gave it", async () => {
    const w = world();
    const seen: unknown[] = [];
    w.services.apiTokens.onCreate = (c) => seen.push(c);
    await w.browser(w.alice.id)("POST", "/api/account/tokens", { name: "<b>Koti", days: 30, canLog: false });
    expect(seen).toEqual([{ accountId: w.alice.id, canReadDrinks: true, name: "<b>Koti", canLog: false, canEditFavorites: false, canAddProducts: false }]);
    const sent: string[] = [];
    const api = { sendMessage: async (to: number, text: string) => void sent.push(`${to} ${text}`) } as never;
    expect(await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, canReadDrinks: true, name: "<b>Koti", canLog: false, canEditFavorites: false, canAddProducts: false })).toBe(1);
    expect(sent[0]).toStartWith("1 🔑 Tunnukseesi luotiin API-avain: <b>&lt;b&gt;Koti</b>.");
    expect(sent[0]).not.toContain("kirjata juomia");
    await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, canReadDrinks: true, name: "Nappi", canLog: true, canEditFavorites: false, canAddProducts: false });
    expect(sent[1]).toContain("kirjata juomia");
    expect(sent[1]).not.toContain("lisätä ja poistaa suosikkeja");
    await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, canReadDrinks: true, name: "Suosikit", canLog: false, canEditFavorites: true, canAddProducts: false });
    expect(sent[2]).toContain("kirjautumatta. Sillä voi myös lisätä ja poistaa suosikkeja. Jos teit");
    await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, canReadDrinks: false, name: "Näyttö", canLog: false, canEditFavorites: false, canAddProducts: true });
    expect(sent[3]).toContain("mutta ei juomiasi. Sillä voi myös lisätä uusia tuotteita kaikkien käyttöön. Jos teit");
  });

  test("the personal-data export lists them without the token", () => {
    const w = world();
    const token = w.token(w.alice.id);
    const logins = w.services.accounts.exportGdpr(w.alice.id)!["logins.json"] as { apiTokens: unknown[] };
    expect(logins.apiTokens).toEqual([{ name: "Skripti", canReadDrinks: true, canLogDrinks: false, canEditFavorites: false, canAddProducts: false, createdAt: new Date(w.clock.now).toISOString(), expiresAt: new Date(w.clock.now + 30 * DAY_MS).toISOString(), lastUsedAt: null }]);
    expect(JSON.stringify(logins)).not.toContain(w.crypto.webTokenKey(token));
  });
});

describe("using a token", () => {
  test("only a live token opens it: not none, a wrong one, a session or an expired one", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    const none = await w.script("/api/v1/estimate");
    expect(none).toMatchObject({ status: 401, data: { error: "unauthorized" } });
    expect(none.headers.get("www-authenticate")).toBe("Bearer");
    expect((await w.script("/api/v1/estimate", `kili_${"a".repeat(43)}`)).status).toBe(401);
    expect((await w.browser(w.alice.id)("GET", "/api/v1/estimate")).status).toBe(401);
    w.clock.now += 30 * DAY_MS - 1;
    expect((await w.script("/api/v1/estimate", token)).status).toBe(200);
    w.clock.now += 1;
    expect((await w.script("/api/v1/estimate", token)).status).toBe(401);
  });

  test("a suspended account's token reads nothing", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    w.services.restrictions.set(w.alice.id, "all", null);
    expect(await w.script("/api/v1/drinks", token)).toMatchObject({ status: 403, data: { error: "suspended" } });
  });

  test("the account's tokens share a budget, and the site has its own", async () => {
    const w = world();
    const [a, b] = [w.token(w.alice.id), w.token(w.alice.id)];
    for (let i = 0; i < 120; i += 1) expect((await w.script("/api/v1/estimate", i % 2 ? a : b)).status).toBe(200);
    expect((await w.script("/api/v1/estimate", a)).status).toBe(429);
    expect((await w.browser(w.alice.id)("GET", "/api/me")).status).toBe(200);
    expect((await w.script("/api/v1/estimate", w.token(w.bob.id))).status).toBe(200);
  });

  test("it is noted when it was last used, and isn't use of the account", async () => {
    const w = world();
    const token = w.token(w.alice.id, 365);
    const active = () => w.db.query("SELECT last_active_at FROM users WHERE id = ?").get(w.alice.id);
    const before = active();
    w.clock.now += 100 * DAY_MS;
    const first = w.clock.now;
    await w.script("/api/v1/estimate", token);
    w.clock.now += MINUTE_MS;
    await w.script("/api/v1/estimate", token);
    expect(w.services.apiTokens.list(w.alice.id)[0]!.lastUsedAt).toBe(first); // written every few minutes
    w.clock.now += 5 * MINUTE_MS;
    await w.script("/api/v1/estimate", token);
    expect(w.services.apiTokens.list(w.alice.id)[0]!.lastUsedAt).toBe(w.clock.now);
    expect(active()).toEqual(before);
  });

  test("the estimate is the site's own", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    expect((await w.script("/api/v1/estimate", token)).data).toEqual({
      time: new Date(w.clock.now).toISOString(),
      permille: 0,
      soberAt: null,
      session: { startedAt: null, drinks: 0, standardDrinks: 0 },
    });
    for (const h of [3, 2, 1]) w.services.drinks.add(w.alice.id, 15_000, "Olut", { at: w.clock.now - h * HOUR_MS });
    const { data } = await w.script("/api/v1/estimate", token);
    const dashboard = (await w.browser(w.alice.id)("GET", "/api/dashboard")).data;
    expect(dashboard.permille).toBeGreaterThan(0);
    expect(data).toEqual({
      time: new Date(w.clock.now).toISOString(),
      permille: dashboard.permille,
      soberAt: new Date(dashboard.soberAt).toISOString(),
      session: { startedAt: new Date(w.clock.now - 3 * HOUR_MS).toISOString(), drinks: 3, standardDrinks: dashboard.session.standardDrinks },
    });
  });

  test("drinks: newest first, by pages and between times", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    w.services.drinks.add(w.bob.id, 15_000, "Bobin");
    const at = (h: number) => w.clock.now - h * HOUR_MS;
    for (const h of [1, 2, 3, 4, 5]) w.services.drinks.add(w.alice.id, 12_000, `Olut ${h}`, { at: at(h), kcal: h === 1 ? 140 : null });
    const names = (r: { data: any }) => r.data.drinks.map((d: { description: string }) => d.description);
    const all = await w.script("/api/v1/drinks", token);
    expect(names(all)).toEqual(["Olut 1", "Olut 2", "Olut 3", "Olut 4", "Olut 5"]);
    expect(all.data.next).toBeNull();
    expect(all.data.drinks[0]).toEqual({ id: expect.any(Number), time: new Date(at(1)).toISOString(), description: "Olut 1", alcoholGrams: 12, standardDrinks: expect.any(Number), kcal: 140 });

    const first = await w.script("/api/v1/drinks?limit=2", token);
    const second = await w.script(`/api/v1/drinks?limit=2&before=${first.data.next}`, token);
    const third = await w.script(`/api/v1/drinks?limit=2&before=${second.data.next}`, token);
    expect([first, second, third].map(names)).toEqual([["Olut 1", "Olut 2"], ["Olut 3", "Olut 4"], ["Olut 5"]]);
    expect(third.data.next).toBeNull();

    const iso = (h: number) => new Date(at(h)).toISOString();
    expect(names(await w.script(`/api/v1/drinks?from=${iso(4)}&to=${iso(2)}`, token))).toEqual(["Olut 3", "Olut 4"]);
    // an offset, its plus sign as it is in the address
    const helsinki = new Date(at(3) + 2 * HOUR_MS).toISOString().replace("Z", "+02:00");
    expect(names(await w.script(`/api/v1/drinks?from=${helsinki}`, token))).toEqual(["Olut 1", "Olut 2", "Olut 3"]);
    for (const bad of ["from=eilen", "to=2026-12-01", "from=2026-13-01T00:00:00Z", "limit=0", "limit=x", "before=x", "from="]) {
      expect(`${bad} ${(await w.script(`/api/v1/drinks?${bad}`, token)).status}`).toBe(`${bad} 400`);
    }
  });
});

describe("logging drinks with a token", () => {
  const BEER = { cl: 33, percent: 4.7 };

  test("only a token made for it may; one that only reads logs nothing", async () => {
    const w = world();
    expect(await w.log(w.token(w.alice.id), BEER)).toMatchObject({ status: 403, data: { error: "read_only" } });
    expect(w.services.drinks.last(w.alice.id)).toBeNull();
    const site = w.browser(w.alice.id);
    expect((await site("POST", "/api/account/tokens", { name: "Nappi", days: 30 })).status).toBe(400); // it must say
    const { token, item } = (await site("POST", "/api/account/tokens", { name: "Nappi", days: 30, canLog: true })).data;
    expect(item.canLog).toBe(true);
    expect((await w.log(token, BEER)).status).toBe(201);
    w.clock.now += HOUR_MS;
    expect((await w.script("/api/v1/estimate", token)).data.permille).toBeGreaterThan(0);
    expect((await w.log(`kili_${"a".repeat(43)}`, BEER)).status).toBe(401);
    w.services.restrictions.set(w.alice.id, "all", null);
    expect((await w.log(token, BEER)).status).toBe(403);
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
  });

  test("a session can't log through it, and a token can't log through the site's own route", async () => {
    const w = world();
    expect((await w.browser(w.alice.id)("POST", "/api/v1/drinks", BEER)).status).toBe(401);
    const site = await w.app(new Request(`${ORIGIN}/api/drinks`, { method: "POST", headers: { authorization: `Bearer ${w.token(w.alice.id, 30, true)}`, origin: ORIGIN, "x-kili": "1" }, body: JSON.stringify({ kind: "custom", ...BEER }) }));
    expect(site.status).toBe(401);
    expect(w.services.drinks.last(w.alice.id)).toBeNull();
  });

  test("it is the drink the site would log, on the token's account", async () => {
    const w = world();
    const { data } = await w.log(w.token(w.alice.id, 30, true), BEER);
    const site = (await w.browser(w.bob.id)("POST", "/api/drinks", { kind: "custom", ...BEER })).data;
    expect(data).toEqual({ id: expect.any(Number), time: new Date(w.clock.now).toISOString(), description: site.description, alcoholGrams: site.alcoholMg / 1000, standardDrinks: site.standardDrinks, kcal: null });
    expect(w.services.drinks.last(w.alice.id)!.id).toBe(data.id);
  });

  test("a name, an earlier time, and what is refused", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const time = new Date(w.clock.now - 2 * HOUR_MS).toISOString();
    expect((await w.log(token, { ...BEER, name: " Oma\nolut ", time })).data).toMatchObject({ description: "Oma olut", time });
    const refused = async (more: object) => {
      const { status, data } = await w.log(token, { ...BEER, ...more });
      return `${status} ${data.error}`;
    };
    for (const cl of [0, -1, 251]) expect(await refused({ cl })).toBe("422 invalid_amount");
    for (const percent of [0, 100]) expect(await refused({ percent })).toBe("422 invalid_amount");
    expect(await refused({ cl: 250, percent: 99 })).toBe("422 too_much");
    for (const name of ["", " ", "x".repeat(61)]) expect(await refused({ name })).toBe("422 invalid_name");
    for (const at of ["eilen", w.clock.now - 8 * DAY_MS, w.clock.now + HOUR_MS]) expect(await refused({ time: typeof at === "number" ? new Date(at).toISOString() : at })).toBe("422 invalid_time");
    for (const bad of [{ cl: "33" }, { percent: null }, { key: "short" }, { time: 5 }]) expect(await refused(bad)).toBe("400 bad_request");
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
  });

  test("the same key logs once, and not again after the drink was deleted", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const sent = { ...BEER, key: "nappi-2026-11-06-1" };
    const first = await w.log(token, sent);
    const again = await w.log(token, sent);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.data).toEqual(first.data);
    expect((await w.log(w.token(w.bob.id, 30, true), sent)).status).toBe(201); // his own drink
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
    w.services.drinks.delete(w.alice.id, first.data.id);
    expect(await w.log(token, sent)).toMatchObject({ status: 410, data: { error: "taken_back" } });
  });

  test("a favourite by its id, as the site logs it", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true); // logging one takes no right to change them
    w.services.favorites.add(w.alice.id, w.services.drinks.add(w.alice.id, 14_000, "Karhu", { productId: "123", kcal: 150, at: w.clock.now - 5 * HOUR_MS }));
    const { id } = w.services.favorites.list(w.alice.id)[0]!;
    const time = new Date(w.clock.now - HOUR_MS).toISOString();
    const sent = { favoriteId: id, time, key: "nappi-2026-11-06-2" };
    const first = await w.log(token, sent);
    expect(first).toMatchObject({ status: 201, data: { description: "Karhu", alcoholGrams: 14, kcal: 150, time } });
    expect(w.services.drinks.get(w.alice.id, first.data.id)!.productId).toBe("123");
    expect(await w.log(w.token(w.alice.id), { favoriteId: id })).toMatchObject({ status: 403, data: { error: "read_only" } });
    for (const more of [BEER, { name: "Olut" }]) expect(await w.log(token, { favoriteId: id, ...more })).toMatchObject({ status: 400, data: { error: "bad_request" } }); // which one?
    expect((await w.log(token, { favoriteId: "1" })).status).toBe(400);
    w.services.favorites.remove(w.alice.id, id);
    expect(await w.log(token, { favoriteId: id })).toMatchObject({ status: 404, data: { error: "not_found" } });
    expect(await w.log(token, sent)).toMatchObject({ status: 200, data: first.data }); // a retry needs no favourite any more
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(2);
  });

  test("logging counts as using the account", async () => {
    const w = world();
    const token = w.token(w.alice.id, 365, true);
    w.clock.now += 100 * DAY_MS;
    await w.log(token, BEER);
    expect(w.db.query("SELECT last_active_at AS at FROM users WHERE id = ?").get(w.alice.id)).toEqual({ at: w.clock.now });
  });
});

describe("favourites with a token", () => {
  const BEER = { cl: 33, percent: 4.7 };
  const PATH = "/api/v1/favorites";

  test("any token reads them; only one made for it changes them, and logging is another right", async () => {
    const w = world();
    w.services.favorites.add(w.alice.id, w.services.drinks.add(w.alice.id, 12_000, "Olut", { kcal: 140 }));
    w.services.favorites.add(w.bob.id, w.services.drinks.add(w.bob.id, 12_000, "Bobin"));
    const mine = w.services.favorites.list(w.alice.id)[0]!;
    for (const token of [w.token(w.alice.id), w.token(w.alice.id, 30, true)]) {
      expect((await w.script(PATH, token)).data).toEqual({ favorites: [{ id: mine.id, description: "Olut", alcoholGrams: 12, standardDrinks: 1, kcal: 140 }], max: 8 });
      expect(await w.send("POST", PATH, token, BEER)).toMatchObject({ status: 403, data: { error: "read_only" } });
      expect(await w.send("DELETE", `${PATH}/${mine.id}`, token)).toMatchObject({ status: 403, data: { error: "read_only" } });
    }
    expect(w.services.favorites.list(w.alice.id)).toEqual([mine]);
    expect(await w.log(w.token(w.alice.id, 30, false, true), BEER)).toMatchObject({ status: 403, data: { error: "read_only" } });
  });

  test("the right is chosen when the token is made; a page from before it gives none", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const make = async (more: object) => (await site("POST", "/api/account/tokens", { name: "Nappi", days: 30, canLog: false, ...more })).data;
    expect((await make({})).item.canEditFavorites).toBe(false);
    const { token, item } = await make({ canEditFavorites: true });
    expect(item).toMatchObject({ canLog: false, canEditFavorites: true });
    expect((await site("GET", "/api/account/tokens")).data.tokens.map((t: ApiTokenItem) => t.canEditFavorites)).toEqual([false, true]);
    expect((await w.send("POST", PATH, token, BEER)).status).toBe(201);
    expect((await site("POST", PATH, BEER)).status).toBe(401); // a session isn't a token
  });

  test("adding an amount or a logged drink, each once, and removing", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, false, true);
    const first = await w.send("POST", PATH, token, { ...BEER, name: " Oma\nolut " });
    expect(first).toMatchObject({ status: 201, data: { description: "Oma olut", kcal: null } });
    expect(await w.send("POST", PATH, token, { ...BEER, name: "Oma olut" })).toMatchObject({ status: 200, data: first.data });
    // named by its size, as the drink it would be
    const sized = await w.send("POST", PATH, token, BEER);
    expect(sized.data.description).toBe((await w.log(w.token(w.alice.id, 30, true), BEER)).data.description);
    // a logged drink keeps its product and energy
    const drink = w.services.drinks.add(w.alice.id, 14_000, "Karhu", { productId: "123", kcal: 150 });
    const pinned = await w.send("POST", PATH, token, { drinkId: drink.id });
    expect(pinned).toMatchObject({ status: 201, data: { description: "Karhu", alcoholGrams: 14, kcal: 150 } });
    expect(w.services.favorites.get(w.alice.id, pinned.data.id)!.productId).toBe("123");
    const ids = async () => (await w.script(PATH, token)).data.favorites.map((f: { id: number }) => f.id);
    expect(await ids()).toEqual([first.data.id, sized.data.id, pinned.data.id]);
    expect(await w.send("DELETE", `${PATH}/${first.data.id}`, token)).toMatchObject({ status: 200, data: { ok: true } });
    expect((await w.send("DELETE", `${PATH}/${first.data.id}`, token)).status).toBe(404);
    expect(await ids()).toEqual([sized.data.id, pinned.data.id]);
    expect((await w.browser(w.alice.id)("GET", "/api/favorites")).data.favorites).toHaveLength(2);
  });

  test("what is refused, and one too many", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, false, true);
    const refused = async (body: unknown) => {
      const { status, data } = await w.send("POST", PATH, token, body);
      return `${status} ${data.error}`;
    };
    expect(await refused({ ...BEER, cl: 0 })).toBe("422 invalid_amount");
    expect(await refused({ cl: 250, percent: 99 })).toBe("422 too_much");
    expect(await refused({ ...BEER, name: " " })).toBe("422 invalid_name");
    expect(await refused({ drinkId: 999 })).toBe("404 not_found");
    for (const bad of [{}, { cl: 33 }, { drinkId: "1" }, { ...BEER, drinkId: 1 }]) expect(await refused(bad)).toBe("400 bad_request");
    for (let i = 0; i < 8; i += 1) expect((await w.send("POST", PATH, token, { ...BEER, name: `Olut ${i}` })).status).toBe(201);
    expect(await refused(BEER)).toBe("409 favorites_full");
    expect((await w.send("POST", PATH, token, { ...BEER, name: "Olut 1" })).status).toBe(200);
  });

  test("a removed one's id is never another's: a script may still have it", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true, true);
    const add = async (name: string) => (await w.send("POST", PATH, token, { ...BEER, name })).data.id as number;
    const old = await add("Olut");
    await w.send("DELETE", `${PATH}/${old}`, token);
    expect(await add("Viini")).toBeGreaterThan(old);
    expect(await w.log(token, { favoriteId: old })).toMatchObject({ status: 404, data: { error: "not_found" } });
  });

  test("migration 62 keeps the favourites there were, and their ids", () => {
    const db = new Database(":memory:");
    const crypto = createCrypto(TEST_SECRET);
    migrate(db, { to: 61, crypto });
    db.run("INSERT INTO users (id, name_enc, body_enc, created_at, last_active_at) VALUES ('u', '', '', 1, 1)");
    for (const [id, name] of [[3, "Olut"], [7, "Viini"]] as const) {
      db.query("INSERT INTO favorites (id, user_id, description, alcohol_mg, product_id, kcal, created_at) VALUES (?, 'u', ?, 12000, '123', 140, 5)").run(id, name);
    }
    const rows = () => db.query("SELECT * FROM favorites ORDER BY id").all();
    const before = rows();
    migrate(db, { crypto });
    expect(rows()).toEqual(before);
    db.run("DELETE FROM favorites WHERE id = 7");
    db.run("INSERT INTO favorites (user_id, description, alcohol_mg, created_at) VALUES ('u', 'Siideri', 1, 6)");
    expect(db.query("SELECT max(id) AS id FROM favorites").get()).toEqual({ id: 8 });
    db.close();
  });

  test("changing them isn't use of the account", async () => {
    const w = world();
    const token = w.token(w.alice.id, 365, false, true);
    const active = () => w.db.query("SELECT last_active_at FROM users WHERE id = ?").get(w.alice.id);
    const before = active();
    w.clock.now += 100 * DAY_MS;
    expect((await w.send("POST", PATH, token, BEER)).status).toBe(201);
    expect(active()).toEqual(before);
  });
});

describe("a token for the estimate alone", () => {
  test("shows the estimate and its curve, and nothing of the drinks", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const { token, item } = (await site("POST", "/api/account/tokens", { name: "Seinä", days: 30, canLog: false, canReadDrinks: false })).data;
    expect(item).toMatchObject({ canReadDrinks: false, canLog: false, canEditFavorites: false });
    w.services.drinks.add(w.alice.id, 15_000, "Salainen", { at: w.clock.now - 2 * HOUR_MS });
    const estimate = await w.script("/api/v1/estimate", token);
    expect(estimate).toMatchObject({ status: 200, data: { permille: expect.any(Number), session: null } });
    expect(estimate.data.permille).toBeGreaterThan(0);
    expect((await w.script("/api/v1/curve", token)).status).toBe(200);
    for (const path of ["drinks", "favorites", "mixes", "totals"]) {
      expect(await w.script(`/api/v1/${path}`, token)).toMatchObject({ status: 403, data: { error: "estimate_only" } });
    }
    expect((w.services.accounts.exportGdpr(w.alice.id)!["logins.json"] as { apiTokens: unknown[] }).apiTokens).toMatchObject([{ canReadDrinks: false }]);
  });

  test("it may log, but not change the favourites, which would show them", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const ask = (more: object) => site("POST", "/api/account/tokens", { name: "x", days: 30, canLog: true, canReadDrinks: false, ...more });
    expect((await ask({ canEditFavorites: true })).status).toBe(400);
    const { token } = (await ask({ canEditFavorites: false })).data;
    expect((await w.log(token, { cl: 33, percent: 4.7 })).status).toBe(201);
    expect((await w.script("/api/v1/drinks", token)).status).toBe(403);
  });
});

describe("the curve and the totals", () => {
  test("the curve is the home page's, and all zeros when there is nothing", async () => {
    const w = world();
    const token = w.token(w.alice.id);
    const empty = (await w.script("/api/v1/curve", token)).data;
    expect(empty.time).toBe(new Date(w.clock.now).toISOString());
    expect(empty.points.length).toBeGreaterThan(140);
    expect(new Set(empty.points.map((p: { permille: number }) => p.permille))).toEqual(new Set([0]));
    w.clock.now += 5 * MINUTE_MS;
    w.services.drinks.add(w.alice.id, 30_000, "Olut", { at: w.clock.now - 3 * HOUR_MS });
    const { data } = await w.script("/api/v1/curve", token);
    const line = (await w.browser(w.alice.id)("GET", "/api/dashboard")).data.chart.lines[0];
    expect(data.points).toEqual(line.points.map(([t, v]: [number, number]) => ({ time: new Date(t).toISOString(), permille: v })));
    expect(data.points.find((p: { time: string }) => p.time === data.time).permille).toBeGreaterThan(0);
    expect(Date.parse(data.points[0].time)).toBeLessThanOrEqual(w.clock.now - DAY_MS);
    expect(Date.parse(data.points.at(-1).time)).toBeGreaterThanOrEqual(w.clock.now + 12 * HOUR_MS);
  });

  test("totals by night, week and month: the current first, empty ones too", async () => {
    const w = world(); // Friday 6 November 2026, 22:00 in Finland
    const token = w.token(w.alice.id);
    w.services.drinks.add(w.bob.id, 12_000, "Bobin");
    for (const at of [
      "2026-11-06T19:00:00Z", // Friday
      "2026-11-05T23:00:00Z", // 1 a.m. on Friday: Thursday's night
      "2026-11-06T09:59:59Z", // a second to noon on Friday: still Thursday's
      "2026-11-02T10:00:00Z", // Monday noon
      "2026-11-01T22:00:00Z", // midnight before Monday: Sunday, so last week's
      "2026-10-25T00:30:00Z", // the night the clocks change: Saturday 24 October
    ]) w.services.drinks.add(w.alice.id, 12_000, "Olut", { at: Date.parse(at) });
    const totals = async (query: string) => {
      const { data } = await w.script(`/api/v1/totals${query}`, token);
      return data.totals.map((t: { from: string; drinks: number }) => `${t.from} ${t.drinks}`);
    };
    expect(await totals("?count=6")).toEqual(["2026-11-06 1", "2026-11-05 2", "2026-11-04 0", "2026-11-03 0", "2026-11-02 1", "2026-11-01 1"]);
    expect(await totals("?by=week&count=3")).toEqual(["2026-11-02 4", "2026-10-26 1", "2026-10-19 1"]);
    expect(await totals("?by=month&count=3")).toEqual(["2026-11-01 5", "2026-10-01 1", "2026-09-01 0"]);
    expect(await totals("")).toHaveLength(30);
    expect((await w.script("/api/v1/totals?count=2", token)).data).toEqual({
      by: "day",
      totals: [
        { from: "2026-11-06", drinks: 1, alcoholGrams: 12, standardDrinks: 1 },
        { from: "2026-11-05", drinks: 2, alcoholGrams: 24, standardDrinks: 2 },
      ],
    });
    for (const bad of ["by=year", "by=", "count=0", "count=367", "count=x"]) expect(`${bad} ${(await w.script(`/api/v1/totals?${bad}`, token)).status}`).toBe(`${bad} 400`);
  });
});

describe("taking a drink back", () => {
  const BEER = { cl: 33, percent: 4.7 };
  const KEY = "nappi-2026-11-06-3";

  test("by its key, once, and it isn't logged again", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    w.services.drinks.add(w.alice.id, 12_000, "Muu");
    expect((await w.log(token, { ...BEER, key: KEY })).status).toBe(201);
    const back = (t: string, key = KEY) => w.send("DELETE", `/api/v1/drinks/key/${key}`, t);
    expect(await back(w.token(w.alice.id))).toMatchObject({ status: 403, data: { error: "read_only" } });
    expect(await back(w.token(w.bob.id, 30, true))).toMatchObject({ status: 200, data: { deleted: false } });
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(2);
    expect(await back(token)).toMatchObject({ status: 200, data: { ok: true, deleted: true } });
    expect(await back(token)).toMatchObject({ status: 200, data: { ok: true, deleted: false } });
    expect(w.services.drinks.since(w.alice.id, 0).map((d) => d.description)).toEqual(["Muu"]);
    expect((await w.log(token, { ...BEER, key: KEY })).status).toBe(410);
    expect((await back(token, "lyhyt")).status).toBe(404);
  });

  test("before it arrives: then it is never logged", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    expect((await w.send("DELETE", `/api/v1/drinks/key/${KEY}`, token)).data).toEqual({ ok: true, deleted: false });
    expect((await w.log(token, { ...BEER, key: KEY })).status).toBe(410);
  });

  test("not an old one: keys can be guessed", async () => {
    const w = world();
    const token = w.token(w.alice.id, 365, true);
    await w.log(token, { ...BEER, key: KEY, time: new Date(w.clock.now - 7 * DAY_MS).toISOString() });
    await w.log(token, { ...BEER, key: `${KEY}-b`, time: new Date(w.clock.now - 7 * DAY_MS).toISOString() });
    expect((await w.send("DELETE", `/api/v1/drinks/key/${KEY}`, token)).data.deleted).toBe(true);
    w.clock.now += DAY_MS + MINUTE_MS;
    expect(await w.send("DELETE", `/api/v1/drinks/key/${KEY}-b`, token)).toMatchObject({ status: 409, data: { error: "too_old" } });
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
  });
});

describe("logging mixes and barcodes", () => {
  test("a mix by its id", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const part = { name: "Gin", cl: 4, percent: 40, kcal100: 220, productId: null };
    const saved = w.services.mixes.save(w.alice.id, { name: "Gin tonic", parts: [part, { ...part, name: "Tonic", cl: 16, percent: 0, kcal100: 0 }] });
    if (saved.result !== "saved") throw new Error("mix");
    const { mix } = saved;
    const listed = (await w.script("/api/v1/mixes", token)).data;
    expect(listed).toEqual({ mixes: [{ id: mix.id, name: "Gin tonic", cl: 20, alcoholGrams: mix.alcoholMg / 1000, standardDrinks: expect.any(Number), kcal: mix.kcal }] });
    expect(await w.log(token, { mixId: mix.id })).toMatchObject({ status: 201, data: { description: "Gin tonic", alcoholGrams: mix.alcoholMg / 1000, kcal: mix.kcal } });
    expect(await w.log(token, { mixId: mix.id, favoriteId: 1 })).toMatchObject({ status: 400 });
    // as the favourites' ids: never given to another
    w.services.mixes.remove(w.alice.id, mix.id);
    const next = w.services.mixes.save(w.alice.id, { name: "Toinen", parts: [part] });
    expect(next.result === "saved" && next.mix.id).toBeGreaterThan(mix.id);
    expect(await w.log(token, { mixId: mix.id })).toMatchObject({ status: 404, data: { error: "not_found" } });
  });

  test("a can by its barcode is one drink, as picked on the site", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const { data } = await w.log(token, { ean: "4006381333931" });
    const site = await w.browser(w.bob.id)("POST", "/api/drinks", { kind: "product", productId: "700004", serving: "c50" });
    expect(site.status).toBe(201);
    expect(data).toMatchObject({ description: site.data.description, alcoholGrams: site.data.alcoholMg / 1000, kcal: 350 });
    expect(w.services.drinks.get(w.alice.id, data.id)!.productId).toBe("700004");
    expect((await w.log(token, { ean: "4006381333931", cl: 25 })).data.description).toContain("(25 cl)");
    expect(w.asked).toEqual([]); // the catalogue knew it
  });

  test("from the Worker, a bottle needs the amount; a retry asks nobody", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    Object.assign(w.worker, { status: 200, id: "700010" });
    const ean = "6410405060457";
    expect(await w.log(token, { ean })).toMatchObject({ status: 422, data: { error: "size_needed" } });
    const sent = { ean, cl: 12, key: "skanneri-2026-11-06" };
    const first = await w.log(token, sent);
    expect(first).toMatchObject({ status: 201, data: { description: "🍷 Château Testi 2022 (12 cl)" } });
    const { asked } = w;
    asked.length = 0;
    w.clock.now += 2 * DAY_MS;
    w.worker.status = 503;
    expect(await w.log(token, sent)).toMatchObject({ status: 200, data: first.data });
    expect(asked).toEqual([]);
    expect(await w.log(token, { ean, cl: 0 })).toMatchObject({ status: 422, data: { error: "invalid_amount" } });
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
  });

  test("a user-added product, and what can't be logged", async () => {
    const w = world();
    const token = w.token(w.alice.id, 30, true);
    const refused = async (body: object) => {
      const { status, data } = await w.log(token, body);
      return `${status} ${data.error}`;
    };
    expect(await refused({ ean: "6410405060457" })).toBe("404 unknown_barcode");
    w.services.customProducts.save({ ean: "6410405060457", kind: "olut", name: "Kotiolut", sizeL: 0.33, abv: 5, kcal100: null }, w.bob.id, false);
    const { data } = await w.log(token, { ean: "6410405060457" });
    expect(data.description).toContain("Kotiolut (33 cl)");
    expect(w.services.drinks.get(w.alice.id, data.id)!.productId).toBeNull();
    expect(await refused({ ean: "123" })).toBe("422 invalid_barcode");
    Object.assign(w.worker, { status: 200, id: "700040" });
    expect(await refused({ ean: "96385074" })).toBe("422 alcohol_free");
    w.worker.status = 429;
    expect(await refused({ ean: "0036000291452" })).toBe("429 barcode_rate_limited");
    w.worker.status = 500;
    expect(await refused({ ean: "0036000291452" })).toBe("503 barcode_unavailable");
    for (const bad of [{ ean: 96385074 }, { ean: "96385074", percent: 5 }, { ean: "96385074", name: "x" }]) expect(await refused(bad)).toBe("400 bad_request");
  });

  test("migration 63 keeps the mixes there were, and older tokens see what they saw", () => {
    const db = new Database(":memory:");
    const crypto = createCrypto(TEST_SECRET);
    migrate(db, { to: 62, crypto });
    db.run("INSERT INTO users (id, name_enc, body_enc, created_at, last_active_at) VALUES ('u', '', '', 1, 1)");
    db.run("INSERT INTO mixes (id, user_id, name_enc, parts_enc, alcohol_mg, kcal, created_at, updated_at) VALUES (4, 'u', 'n', 'p', 12000, NULL, 5, 6)");
    db.run("INSERT INTO api_tokens (token_hash, account_id, name_enc, can_log, created_at, expires_at) VALUES ('h', 'u', '', 1, 1, 2)");
    const before = db.query("SELECT * FROM mixes").all();
    migrate(db, { crypto });
    expect(db.query("SELECT * FROM mixes").all()).toEqual(before);
    expect(db.query("SELECT can_read_drinks, can_log, can_edit_favorites FROM api_tokens").all()).toEqual([{ can_read_drinks: 1, can_log: 1, can_edit_favorites: 0 }]);
    db.close();
  });
});

describe("adding products with a token", () => {
  const PATH = "/api/v1/products";
  const EAN = "6410405060457";
  const BEER = { ean: EAN, kind: "beer", name: "Kotiolut", cl: 33, percent: 5 };
  /** Made-up EAN-13 codes that pass the checksum. */
  const ean = (n: number) => {
    const digits = `20${String(n).padStart(10, "0")}`;
    const sum = [...digits].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
    return digits + ((10 - (sum % 10)) % 10);
  };
  function adding() {
    const w = world();
    const maker = (accountId: string, canAddProducts = true) => {
      const made = w.services.apiTokens.create(accountId, "Skanneri", 30, { canLog: true, canAddProducts });
      if (made === "limit") throw new Error("limit");
      return made.token;
    };
    const token = maker(w.alice.id);
    const add = async (more: object = {}, t = token) => {
      const { status, data } = await w.send("POST", PATH, t, { ...BEER, ...more });
      return { status, data, said: `${status} ${data.error}` };
    };
    return { ...w, maker, token, add };
  }

  test("one nobody knows is everyone's to log; only a token made for it may", async () => {
    const w = adding();
    expect((await w.add({}, w.maker(w.alice.id, false))).said).toBe("403 read_only");
    expect((await w.log(w.token, { ean: EAN })).data.error).toBe("unknown_barcode");
    expect(await w.add()).toMatchObject({ status: 201, data: { ...BEER, kcal100: null } });
    expect(w.services.customProducts.get(EAN)).toMatchObject({ kind: "olut", name: "Kotiolut", sizeL: 0.33, abv: 5, addedBy: w.alice.id });
    expect((await w.log(w.maker(w.bob.id), { ean: EAN })).data.description).toContain("Kotiolut (33 cl)");
  });

  test("the right is chosen in Settings, off for a page that doesn't say", async () => {
    const w = adding();
    const make = async (more: object) => (await w.browser(w.bob.id)("POST", "/api/account/tokens", { name: "x", days: 30, canLog: false, ...more })).data;
    expect((await make({})).item.canAddProducts).toBe(false);
    const { token, item } = await make({ canAddProducts: true, canReadDrinks: false });
    expect(item).toMatchObject({ canAddProducts: true, canReadDrinks: false });
    expect((await w.add({}, token)).status).toBe(201);
  });

  test("never changes one there is, one's own or as an admin", async () => {
    const w = adding();
    await w.add();
    expect((await w.add()).status).toBe(200); // sent again
    expect((await w.add({ percent: 9 })).said).toBe("409 product_exists");
    expect((await w.add({}, w.maker(w.bob.id))).said).toBe("409 product_exists");
    expect(w.services.customProducts.get(EAN)!.abv).toBe(5);
    expect((await w.add({ ean: "4006381333931" })).said).toBe("409 product_exists"); // the catalogue's
    Object.assign(w.worker, { status: 200, id: "700010" });
    expect((await w.add({ ean: ean(1) })).said).toBe("409 product_exists"); // Alko's, by the Worker
    w.worker.status = 500;
    expect((await w.add({ ean: ean(2) })).said).toBe("503 barcode_unavailable");
    expect(w.services.customProducts.get(ean(2))).toBeNull();
  });

  test("two at the same time: the later changes nothing", async () => {
    const w = adding();
    const both = await Promise.all([w.add(), w.add({ name: "Toinen", percent: 9 })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(w.services.customProducts.get(EAN)!.name).toBe(both.find((r) => r.status === 201)!.data.name);
  });

  test("what is refused", async () => {
    const w = adding();
    for (const [more, said] of [
      [{ ean: "123" }, "422 invalid_barcode"],
      [{ kind: "olut" }, "400 bad_request"],
      [{ cl: "33" }, "400 bad_request"],
      [{ name: " " }, "422 invalid_product_name"],
      [{ cl: 0.5 }, "422 invalid_size"],
      [{ percent: 0.5 }, "422 invalid_abv"],
      [{ kcal100: 1000 }, "422 invalid_kcal"],
    ] as const) expect((await w.add(more)).said).toBe(said);
    w.services.restrictions.set(w.alice.id, "products", null);
    expect((await w.add()).said).toBe("403 products_restricted");
  });

  test("20 a day, and the account's own limit", async () => {
    const w = adding();
    for (let i = 0; i < 20; i += 1) expect((await w.add({ ean: ean(i) })).status).toBe(201);
    expect((await w.add({ ean: ean(20) })).said).toBe("429 too_many_today");
    w.clock.now += DAY_MS;
    for (let i = 20; i < 30; i += 1) expect((await w.add({ ean: ean(i) })).status).toBe(201);
    w.clock.now += MINUTE_MS;
    expect((await w.add({ ean: ean(30) })).said).toBe("409 too_many_products");
  });
});
