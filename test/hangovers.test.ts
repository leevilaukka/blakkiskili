// The morning after: nights (src/lib/hangover.ts), when the home page asks, what a night was,
// what the ratings say, and the API (src/server/api/hangovers.ts).

import { afterEach, describe, expect, test } from "bun:test";
import { findPreset } from "../src/lib/catalog.ts";
import { hangoverLimit, isNightKey, nightByKey, nightNumbers, nightOf, nightToAsk, ratingAverages, type RatedNight } from "../src/lib/hangover.ts";
import { MINUTE_MS } from "../src/lib/units.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const at = (iso: string) => Date.parse(iso);
const beer = findPreset("b33a")!;

describe("nights", () => {
  test("noon to noon in Helsinki, named by the evening's date", () => {
    const night = { key: "2026-12-19", from: at("2026-12-19T10:00:00Z"), to: at("2026-12-20T10:00:00Z") };
    expect(nightOf(at("2026-12-19T20:00:00Z"))).toEqual(night); // Saturday 22:00
    expect(nightOf(at("2026-12-20T03:00:00Z"))).toEqual(night); // Sunday 05:00
    expect(nightOf(at("2026-12-20T10:00:00Z")).key).toBe("2026-12-20"); // Sunday noon: the next
    expect(nightByKey("2026-12-19")).toEqual(night);
    // The clocks go forward on Sunday 2026-03-29: that night is 23 hours
    const spring = nightByKey("2026-03-28");
    expect([spring.from, spring.to]).toEqual([at("2026-03-28T10:00:00Z"), at("2026-03-29T09:00:00Z")]);
    expect(isNightKey("2026-02-28")).toBe(true);
    expect(isNightKey("2026-02-30")).toBe(false);
    expect(isNightKey("2026-2-3")).toBe(false);
  });

  // Saturday 20:00-01:30 Helsinki
  const drinks = [at("2026-12-19T18:00:00Z"), at("2026-12-19T21:00:00Z"), at("2026-12-19T23:30:00Z")].map((t) => ({ alcoholMg: beer.mg, createdAt: t }));
  const never = () => false;

  test("the home page asks from 6 h after the last drink until midnight after the morning", () => {
    expect(nightToAsk(drinks, at("2026-12-20T05:00:00Z"), never)).toBeNull(); // 07:00, 5.5 h after
    expect(nightToAsk(drinks, at("2026-12-20T06:00:00Z"), never)?.key).toBe("2026-12-19"); // 08:00
    expect(nightToAsk(drinks, at("2026-12-20T21:50:00Z"), never)?.key).toBe("2026-12-19"); // Sunday 23:50
    expect(nightToAsk(drinks, at("2026-12-20T22:10:00Z"), never)).toBeNull(); // Monday 00:10
    expect(nightToAsk(drinks, at("2026-12-20T06:00:00Z"), (k) => k === "2026-12-19")).toBeNull(); // rated
    expect(nightToAsk([], at("2026-12-20T06:00:00Z"), never)).toBeNull();
    // Drinking again on Sunday evening: not now
    const sunday = [...drinks, { alcoholMg: beer.mg, createdAt: at("2026-12-20T17:00:00Z") }];
    expect(nightToAsk(sunday, at("2026-12-20T18:00:00Z"), never)).toBeNull();
  });

  test("a night's drinks and peak estimate", () => {
    const body = { weight: 70, height: 170, gender: "nainen" as const, model: [] };
    const n = nightNumbers(body, drinks, nightByKey("2026-12-19"), at("2026-12-20T10:00:00Z"));
    expect(n.drinks).toBe(3);
    expect(n.standardDrinks).toBeCloseTo((3 * beer.mg) / 12000, 6);
    expect(n.peak).toBeGreaterThan(0.2);
    expect(n.peak).toBeLessThan(1);
    expect(nightNumbers(body, drinks, nightByKey("2026-12-18"), at("2026-12-20T10:00:00Z"))).toEqual({ drinks: 0, standardDrinks: 0, peak: 0 });
  });
});

describe("what the ratings say", () => {
  const night = (standardDrinks: number, rating: RatedNight["rating"]): RatedNight => ({ standardDrinks, peak: standardDrinks / 8, rating });
  const nights = [night(2, 0), night(3, 0), night(4, 1), night(5, 1), night(8, 3), night(9, 4), night(10, 2)];

  test("the limit between good and bad mornings, halfway between them", () => {
    expect(hangoverLimit(nights, (n) => n.standardDrinks, 1)).toEqual({ value: 7, right: 7, total: 7 }); // (5 + 8) / 2 = 6.5
    expect(hangoverLimit(nights, (n) => n.peak, 0.1)?.value).toBeCloseTo(0.8, 10);
    // one exception still leaves it right often enough
    expect(hangoverLimit([...nights, night(3, 2)], (n) => n.standardDrinks, 1)).toEqual({ value: 7, right: 7, total: 8 });
  });

  test("no limit without enough nights, good and bad ones, or a pattern", () => {
    expect(hangoverLimit(nights.slice(0, 5), (n) => n.standardDrinks, 1)).toBeNull();
    expect(hangoverLimit(nights.map((n) => ({ ...n, rating: 0 })), (n) => n.standardDrinks, 1)).toBeNull();
    const mixed = [night(2, 3), night(3, 0), night(4, 3), night(5, 0), night(8, 3), night(9, 0), night(10, 3)];
    expect(hangoverLimit(mixed, (n) => n.standardDrinks, 1)).toBeNull();
    // nights without drinks don't count
    expect(hangoverLimit([...nights.slice(0, 5), night(0, 4), night(0, 4)], (n) => n.standardDrinks, 1)).toBeNull();
  });

  test("no limit that hardly beats always guessing the commoner kind", () => {
    const limit = (ns: RatedNight[]) => hangoverLimit(ns, (n) => n.standardDrinks, 1);
    const good = (n: number) => Array.from({ length: n }, (_, i) => night(1 + (i % 8), 0));
    // 16 of 20 good: the guess is right 16 times, a limit just under the biggest night 17 (85 %)
    const rare = [...good(16), night(2, 3), night(4, 3), night(6, 3), night(12, 3)];
    expect(limit(rare)).toBeNull();
    // the same share of bad mornings, but after the big nights
    expect(limit([...good(16), night(6, 3), night(10, 3), night(11, 3), night(12, 3)])).toEqual({ value: 9, right: 19, total: 20 });
    // one night better isn't clear, two are
    expect(limit([night(1, 0), night(2, 0), night(3, 0), night(6, 0), night(5, 3), night(8, 3)])).toBeNull();
    expect(limit([night(1, 0), night(2, 0), night(3, 0), night(4, 0), night(6, 3), night(8, 3)])).toEqual({ value: 5, right: 6, total: 6 });
    // two better, but of many bad mornings
    const many = [...good(12), ...good(12), ...Array.from({ length: 6 }, (_, i) => night(1 + i, 3)), night(10, 3), night(11, 3)];
    expect(limit(many)).toBeNull();
  });

  test("a limit is rare when the ratings have nothing to do with the drinking, and found when they do", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const shown = (count: number, bad: (drinks: number) => number) => {
      const made = Array.from({ length: 400 }, () =>
        Array.from({ length: count }, () => {
          const drinks = 1 + random() * 12;
          return night(drinks, random() < bad(drinks) ? 3 : 0);
        }),
      );
      return made.filter((ns) => hangoverLimit(ns, (n) => n.standardDrinks, 1)).length / made.length;
    };
    for (const share of [0.2, 0.35, 0.5]) {
      expect(shown(10, () => share)).toBeLessThan(0.2);
      expect(shown(50, () => share)).toBeLessThan(0.02);
      expect(shown(200, () => share)).toBe(0);
    }
    const from = (limit: number) => (drinks: number) => 1 / (1 + Math.exp(-(drinks - limit) * 1.2));
    expect(shown(10, from(6))).toBeGreaterThan(0.85);
    expect(shown(50, from(10))).toBeGreaterThan(0.95);
  });

  test("averages per rating given", () => {
    expect(ratingAverages(nights).map((a) => [a.rating, a.nights, a.standardDrinks])).toEqual([
      [0, 2, 2.5],
      [1, 2, 4.5],
      [2, 1, 10],
      [3, 1, 8],
      [4, 1, 9],
    ]);
  });
});

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

describe("the API", () => {
  test("asks about last night, takes a rating, keeps it encrypted and private", async () => {
    const w = setup(at("2026-12-19T18:00:00Z"));
    const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
    const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 80, height: 180, gender: "mies" }).profile;
    for (let i = 0; i < 6; i++) w.services.drinks.add(alice.id, beer.mg, beer.name, { at: w.clock.now + i * 40 * MINUTE_MS, kcal: beer.kcal });
    const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN, auth: { passkeys: false, local: false } });
    apps.push(app);
    const cookies = {
      alice: `__Host-kili=${w.services.webSessions.createSession(alice.id, w.services.identities.key(tg(1))).sessionToken}`,
      bob: `__Host-kili=${w.services.webSessions.createSession(bob.id, w.services.identities.key(tg(2))).sessionToken}`,
    };
    const call = async (who: keyof typeof cookies, method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = { cookie: cookies[who] };
      if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
      const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as any };
    };

    expect((await call("alice", "GET", "/api/hangovers/prompt")).body).toEqual({ prompt: null }); // still drinking
    w.clock.now = at("2026-12-20T08:00:00Z"); // Sunday 10:00
    const { prompt } = (await call("alice", "GET", "/api/hangovers/prompt")).body;
    expect(prompt).toMatchObject({ night: "2026-12-19", drinks: 6, rating: null });
    expect(prompt.peak).toBeGreaterThan(0.5);
    expect((await call("bob", "GET", "/api/hangovers/prompt")).body).toEqual({ prompt: null });

    expect((await call("alice", "PUT", "/api/hangovers/2026-12-19", { rating: 3 })).body).toEqual({ ok: true });
    expect((await call("alice", "GET", "/api/hangovers/prompt")).body).toEqual({ prompt: null });
    expect((await call("alice", "GET", "/api/hangovers/ratings")).body).toEqual({ ratings: { "2026-12-19": 3 } });
    expect((await call("bob", "GET", "/api/hangovers/ratings")).body).toEqual({ ratings: {} });
    const row = w.db.query("SELECT rating_enc FROM hangovers").get() as { rating_enc: string };
    expect(row.rating_enc).not.toBe("3");

    const view = (await call("alice", "GET", "/api/hangovers")).body;
    expect(view.nights).toEqual([expect.objectContaining({ night: "2026-12-19", rating: 3, drinks: 6 })]);
    expect(view).toMatchObject({ rated: 1, needed: 6, limits: { standardDrinks: null, peak: null } });
    expect((await call("bob", "GET", "/api/hangovers")).body.nights).toEqual([]);

    expect((await call("alice", "PUT", "/api/hangovers/2026-12-19", { rating: 5 })).status).toBe(400);
    expect((await call("alice", "PUT", "/api/hangovers/2026-02-30", { rating: 1 })).status).toBe(404);
    expect((await call("alice", "PUT", "/api/hangovers/2026-12-21", { rating: 1 })).status).toBe(422); // hasn't begun
    expect((await call("bob", "DELETE", "/api/hangovers/2026-12-19")).status).toBe(404);

    const gdpr = w.services.accounts.exportGdpr(alice.id)!["mornings-after.json"] as any;
    expect(gdpr.morningsAfter).toEqual([{ night: "2026-12-19", rating: 3, createdAt: "2026-12-20T08:00:00.000Z", updatedAt: "2026-12-20T08:00:00.000Z" }]);

    expect((await call("alice", "DELETE", "/api/hangovers/2026-12-19")).body).toEqual({ ok: true });
    expect((await call("alice", "GET", "/api/hangovers")).body.nights[0].rating).toBeNull();
    w.services.hangovers.rate(alice.id, "2026-12-19", 1);
    w.services.accounts.delete(alice.id);
    expect(w.db.query("SELECT count(*) AS n FROM hangovers").get()).toEqual({ n: 0 });
  });
});
