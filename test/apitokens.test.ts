// Personal API tokens: making and deleting them (Settings), and what they read (/api/v1).

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { ApiTokenItem } from "../shared/api.ts";
import { tellApiToken } from "../src/bot/loginnotice.ts";
import { migrate } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { MAX_API_TOKENS } from "../src/services/apitokens.ts";
import { serveTestApp, setup, TEST_SECRET, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

function world() {
  const w = setup();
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
  return { ...w, alice, bob, app, browser, script, token, log, send };
}

describe("making and deleting tokens", () => {
  test("the token is told once, stored only as a hash and with its name encrypted, and listed without it", async () => {
    const w = world();
    const site = w.browser(w.alice.id);
    const made = await site("POST", "/api/account/tokens", { name: "  Koti\nnäyttö ", days: 90, canLog: false });
    expect(made.status).toBe(201);
    const { token, item } = made.data as { token: string; item: ApiTokenItem };
    expect(token).toMatch(/^kili_[\w-]{43}$/);
    expect(item).toEqual({ ref: expect.stringMatching(/^[0-9a-f]{16}$/), name: "Koti näyttö", canLog: false, canEditFavorites: false, createdAt: w.clock.now, expiresAt: w.clock.now + 90 * DAY_MS, lastUsedAt: null });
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
    expect(seen).toEqual([{ accountId: w.alice.id, name: "<b>Koti", canLog: false, canEditFavorites: false }]);
    const sent: string[] = [];
    const api = { sendMessage: async (to: number, text: string) => void sent.push(`${to} ${text}`) } as never;
    expect(await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, name: "<b>Koti", canLog: false, canEditFavorites: false })).toBe(1);
    expect(sent[0]).toStartWith("1 🔑 Tunnukseesi luotiin API-avain: <b>&lt;b&gt;Koti</b>.");
    expect(sent[0]).not.toContain("kirjata juomia");
    await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, name: "Nappi", canLog: true, canEditFavorites: false });
    expect(sent[1]).toContain("kirjata juomia");
    expect(sent[1]).not.toContain("lisätä ja poistaa suosikkeja");
    await tellApiToken({ api, services: w.services }, { accountId: w.alice.id, name: "Suosikit", canLog: false, canEditFavorites: true });
    expect(sent[2]).toContain("kirjautumatta. Sillä voi myös lisätä ja poistaa suosikkeja. Jos teit");
  });

  test("the personal-data export lists them without the token", () => {
    const w = world();
    const token = w.token(w.alice.id);
    const logins = w.services.accounts.exportGdpr(w.alice.id)!["logins.json"] as { apiTokens: unknown[] };
    expect(logins.apiTokens).toEqual([{ name: "Skripti", canLogDrinks: false, canEditFavorites: false, createdAt: new Date(w.clock.now).toISOString(), expiresAt: new Date(w.clock.now + 30 * DAY_MS).toISOString(), lastUsedAt: null }]);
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
    expect(w.services.apiTokens.prune()).toBe(1);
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
