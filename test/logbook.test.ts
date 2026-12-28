// The logbook's totals and nights, and the latest drinks for the quick buttons and the product search,
// are read a row at a time and only as far as they go
// (src/services/drinks.ts), and are exactly what reading everything gave. The reference here is
// that older way, kept as the definition of the right answer.

import { describe, expect, test } from "bun:test";
import type { DrinkNight } from "../shared/api.ts";
import { historyPeak } from "../src/lib/chart.ts";
import { EBAC_WINDOW_MS, MAX_SESSION_CHART_MS, SESSION_GAP_MS, sessionSpan } from "../src/lib/nights.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, toStandardDrinks } from "../src/lib/units.ts";
import type { Drink, DrinkFilter } from "../src/services/drinks.ts";
import { countQueries, setup, tg } from "./helpers.ts";

const NOW = Date.parse("2026-12-20T10:00:00Z");

function world(times: readonly number[], describe: (i: number) => string = (i) => (i % 9 === 4 ? "Glögi 100%" : `Olut ${i % 3}`)) {
  const w = setup(NOW);
  const profile = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 172, gender: "nainen" }).profile;
  const other = w.services.accounts.register(tg(2), { name: "bob", weight: 80, height: 180, gender: "mies" }).profile;
  const insert = w.db.query("INSERT INTO drinks (user_id, alcohol_mg, description, created_at, kcal) VALUES (?, ?, ?, ?, ?)");
  w.db.transaction(() => {
    times.forEach((t, i) => insert.run(profile.id, 8000 + ((i * 977) % 9000), describe(i), t, i % 4 ? 90 + (i % 60) : null));
    // someone else's in every pause, which must not join two nights
    for (const t of new Set(times.slice(0, 50))) insert.run(other.id, 12_000, "Glögi 100%", t + 5 * HOUR_MS, 100);
  })();
  return { ...w, profile, drinks: w.services.drinks };
}
type World = ReturnType<typeof world>;

const like = (d: Drink, q: string) => d.description.toLowerCase().includes(q.toLowerCase());
const matching = (all: readonly Drink[], f: DrinkFilter) =>
  all.filter((d) => (f.from === undefined || d.createdAt >= f.from) && (f.to === undefined || d.createdAt < f.to) && (!f.q || like(d, f.q)));

function totalsOf(list: readonly Drink[]) {
  let sessions = 0;
  let prev = -Infinity;
  for (const d of list) {
    if (d.createdAt - prev > SESSION_GAP_MS) sessions += 1;
    prev = d.createdAt;
  }
  return {
    count: list.length,
    alcoholMg: list.reduce((sum, d) => sum + d.alcoholMg, 0),
    energy: { kcal: list.reduce((sum, d) => sum + (d.kcal ?? 0), 0), unknown: list.filter((d) => d.kcal === null).length },
    sessions,
  };
}

function nightsByAll({ profile }: World, all: readonly Drink[], page: readonly Drink[]): DrinkNight[] {
  const groups: Drink[][] = [];
  for (const d of all) {
    const last = groups.at(-1);
    if (last && d.createdAt - last.at(-1)!.createdAt <= SESSION_GAP_MS) last.push(d);
    else groups.push([d]);
  }
  return groups
    .filter((g) => g.some((d) => page.some((p) => p.createdAt === d.createdAt)))
    .map((own) => {
      const [start, end] = [own[0]!.createdAt, own.at(-1)!.createdAt];
      const span = sessionSpan(start, end, NOW);
      const before = all.filter((d) => d.createdAt > start - EBAC_WINDOW_MS && d.createdAt <= span.to);
      return {
        start,
        end,
        count: own.length,
        standardDrinks: toStandardDrinks(own.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
        kcal: own.reduce((sum, d) => sum + (d.kcal ?? 0), 0),
        peak: end - start > MAX_SESSION_CHART_MS ? null : historyPeak(profile, before, span),
      };
    })
    .reverse();
}

/** Every page of a filter, and its totals, against the reference. */
function check(w: World, filter: DrinkFilter, limit = 40) {
  const all = w.drinks.between(w.profile.id, 0, NOW + DAY_MS);
  expect(w.drinks.totals(w.profile.id, filter)).toEqual(totalsOf(matching(all, filter)));
  let before: { at: number; id: number } | undefined;
  let seen = 0;
  for (;;) {
    const page = w.drinks.page(w.profile.id, filter, limit, before);
    expect(w.drinks.nights(w.profile, page)).toEqual(nightsByAll(w, all, page));
    seen += page.length;
    if (page.length < limit) break;
    before = { at: page.at(-1)!.createdAt, id: page.at(-1)!.id };
  }
  expect(seen).toBe(matching(all, filter).length);
}

describe("the logbook's totals and nights are what reading everything gives", () => {
  test("random histories, with every filter", () => {
    for (let seed = 1; seed <= 4; seed += 1) {
      let s = seed * 7919;
      const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
      let t = NOW - 5 * MINUTE_MS;
      const times = Array.from({ length: 400 }, () => (t -= Math.round((rnd() < 0.8 ? rnd() * 3 : rnd() * 60) * HOUR_MS) + 1));
      const w = world(times);
      const middle = times[200]!;
      for (const f of [{}, { q: "glögi" }, { q: "100%" }, { q: "_" }, { q: "nothing like it" }, { from: middle }, { to: middle }, { from: times[300]!, to: times[100]!, q: "olut 1" }]) check(w, f);
    }
  });

  test("no drinks, one, several at the same moment, and pauses of exactly 6 h and a millisecond more", () => {
    check(world([]), {});
    check(world([NOW - DAY_MS]), {});
    const at = NOW - 3 * DAY_MS;
    const w = world([at, at, at, at + SESSION_GAP_MS, at + SESSION_GAP_MS, at + 2 * SESSION_GAP_MS + 1], (i) => `Juoma ${i}`);
    expect(w.drinks.totals(w.profile.id, {}).sessions).toBe(2);
    for (const limit of [1, 2, 3, 40]) check(w, {}, limit);
  });

  test("a drink dated just ahead of the clock, and a night too long for a curve", () => {
    check(world([NOW - HOUR_MS, NOW + 3]), {}, 1);
    const w = world(Array.from({ length: 60 }, (_, i) => NOW - i * 4 * HOUR_MS));
    check(w, {}, 7);
    expect(w.drinks.nights(w.profile, w.drinks.page(w.profile.id, {}, 5))[0]).toMatchObject({ count: 60, peak: null });
  });
});

describe("the logbook reads no more than it needs", () => {
  const read = (n: number, gapMs: (i: number) => number, filter: DrinkFilter = {}) => {
    let t = NOW;
    const w = world(Array.from({ length: n }, (_, i) => (t -= gapMs(i))));
    const page = w.drinks.page(w.profile.id, filter, 100);
    const { during, rowsDuring } = countQueries(w.db);
    const totals = () => w.drinks.totals(w.profile.id, filter);
    const nights = () => w.drinks.nights(w.profile, page);
    return { totals: during(totals), totalRows: rowsDuring(totals), nights: during(nights), nightRows: rowsDuring(nights) };
  };
  const evenings = (i: number) => (i % 6 === 5 ? 2 * DAY_MS : 40 * MINUTE_MS);

  test("as many queries with 10,000 drinks as with 100, and the totals never hold the drinks", () => {
    const [small, big] = [read(100, evenings), read(10_000, evenings)];
    expect(small).toMatchObject({ totals: 1, nights: 3 });
    expect(big).toMatchObject({ totals: 1, nights: 3 });
    // the pauses are found by reading every drink's time, but one at a time
    expect(big.totalRows).toEqual({ read: 10_000, held: 1 });
    // the page's nights and the three days before them, not the years
    expect(big.nightRows.read).toBeLessThan(150);
  });

  test("a history without a pause takes one query to its end, not one a drink", () => {
    expect(read(5000, () => 30 * MINUTE_MS)).toMatchObject({ totals: 1, nights: 3 });
  });

  test("both go by the index on account and time, with nothing sorted", () => {
    const w = world([NOW]);
    const plans: string[] = [];
    const query = w.db.query.bind(w.db);
    w.db.query = ((sql: string) => {
      const marks = sql.split("?").length - 1;
      plans.push((query(`EXPLAIN QUERY PLAN ${sql}`).all(...Array<number>(marks).fill(0)) as { detail: string }[]).map((r) => r.detail).join("; "));
      return query(sql);
    }) as typeof w.db.query;
    w.drinks.totals(w.profile.id, { from: 1, to: NOW, q: "olut" });
    w.drinks.nights(w.profile, w.drinks.page(w.profile.id, {}, 10));
    expect(plans.length).toBe(5);
    for (const plan of plans) {
      expect(plan).toContain("SEARCH drinks USING");
      expect(plan).toContain("(user_id=?");
      expect(plan).not.toContain("TEMP B-TREE FOR ORDER BY");
    }
  });
});

describe("the latest drinks", () => {
  test("are what grouping the whole history gives, whatever is left out", () => {
    for (let seed = 1; seed <= 3; seed += 1) {
      let s = seed * 104_729;
      const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
      let t = NOW;
      const w = world(Array.from({ length: 300 }, () => (t -= 1 + Math.round(rnd() * DAY_MS))), (i) => (i % 5 === 0 ? `Jälki ${i % 7}` : `Olut ${i % 13}`));
      w.db.run("UPDATE drinks SET product_id = CAST(100 + id % 17 AS TEXT) WHERE id % 3 = 0");
      const all = w.drinks.between(w.profile.id, 0, NOW + 1).reverse();
      for (const [n, prefixes] of [[1, []], [2, ["Jälki"]], [6, ["olut", "Jälki 3"]], [100, []], [5, ["Olut", "Jälki"]]] as const) {
        const wanted = all.filter((d, i) => !prefixes.some((p) => d.description.startsWith(p)) && all.findIndex((x) => x.description === d.description) === i);
        expect(w.drinks.recentUnique(w.profile.id, n, prefixes)).toEqual(wanted.slice(0, n));
      }
      const products = [...new Set(all.flatMap((d) => d.productId ?? []))];
      expect(products.length).toBeGreaterThan(10);
      for (const n of [1, 10, 100]) expect(w.drinks.recentProductIds(w.profile.id, n)).toEqual(products.slice(0, n));
    }
    const empty = world([]);
    expect([empty.drinks.recentUnique(empty.profile.id, 6), empty.drinks.recentProductIds(empty.profile.id, 6)]).toEqual([[], []]);
  });
});
