// Calibrate and the mornings read an account's drinks in one query however much there is
// (src/services/drinkwindows.ts), and give exactly what reading and working out each item by
// itself gave. The reference here is that older way, kept as the definition of the right answer.

import { describe, expect, test } from "bun:test";
import type { DrinkSample } from "../src/lib/alcomath.ts";
import { ALGORITHMS, DEFAULT_ALGORITHM, estimateFor, type PersonBody } from "../src/lib/bac.ts";
import { compare, comparisonBy, fitPersonalModel, isFittable, MAX_FIT_SAMPLES, sessionAt, type FitSample } from "../src/lib/calibration.ts";
import { nightByKey, nightOf, type HangoverRating, type Night } from "../src/lib/hangover.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { sealBody } from "../src/db/body.ts";
import { sealReading } from "../src/db/reading.ts";
import { SESSION_GAP_MS } from "../src/services/drinks.ts";
import { joinWindows, readWindows } from "../src/services/drinkwindows.ts";
import { countQueries, setup, tg } from "./helpers.ts";

const NOW = Date.parse("2026-12-20T10:00:00Z");

/** The same numbers on every run. */
function random(seed: number) {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

/**
 * `evenings` evenings back from NOW, of 1 to 9 drinks, some 1 day apart and some weeks (so windows
 * overlap and don't), with `readings` readings spread over them, the body data changing on the way.
 */
function history(evenings: number, readings: number, seed = 1) {
  const w = setup(NOW);
  const rnd = random(seed);
  const { id } = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 172, gender: "nainen" }).profile;
  const insert = w.db.query("INSERT OR IGNORE INTO drinks (user_id, alcohol_mg, description, created_at) VALUES (?, ?, ?, ?)");
  const read = w.db.query(
    "INSERT INTO calibration_observations (user_id, measured_at, reading_enc, body_enc, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)",
  );
  const starts: number[] = [];
  w.db.transaction(() => {
    let start = nightOf(NOW - DAY_MS).from + 6 * HOUR_MS;
    for (let e = 0; e < evenings; e += 1) {
      starts.push(start);
      const drinks = 1 + Math.floor(rnd() * 9);
      for (let i = 0; i < drinks; i += 1) insert.run(id, 6000 + Math.round(rnd() * 16000), `Juoma ${i}`, Math.round(start + i * (10 + rnd() * 70) * MINUTE_MS));
      start -= DAY_MS * (rnd() < 0.7 ? 1 + Math.floor(rnd() * 3) : 10);
    }
    for (let r = 0; r < readings; r += 1) {
      const at = Math.round(starts[r % starts.length]! + rnd() * 14 * HOUR_MS);
      const value = Math.round(rnd() * 1500) / 1000;
      read.run(id, at, sealReading(w.crypto, id, { value: value, unit: "permille", breathRatio: null, permille: value, deviceMaker: null, deviceModel: null }), sealBody(w.crypto, "calibration_observations.body_enc", id, { weight: 65 + (r % 10), height: 172, gender: "nainen" }));
    }
  })();
  return { ...w, id, starts, rnd };
}

type World = ReturnType<typeof history>;
/** One window's drinks with a query of its own. */
const drinksOf = (w: World, from: number, to: number) =>
  (w.db.query("SELECT alcohol_mg, created_at FROM drinks WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at, id").all(w.id, from, to) as { alcohol_mg: number; created_at: number }[]).map(
    (d): DrinkSample => ({ alcoholMg: d.alcohol_mg, createdAt: d.created_at }),
  );

describe("windows of drinks", () => {
  test("overlapping and touching windows are joined, the rest kept apart", () => {
    expect(joinWindows([{ from: 50, to: 60 }, { from: 0, to: 10 }, { from: 5, to: 20 }, { from: 20, to: 30 }, { from: 6, to: 8 }])).toEqual([{ from: 0, to: 30 }, { from: 50, to: 60 }]);
  });

  test("each window gives what a query of its own would, edges included, and nobody else's drinks", () => {
    const w = history(40, 0);
    const other = w.services.accounts.register(tg(2), { name: "bob", weight: 80, height: 180, gender: "mies" }).profile;
    w.services.drinks.add(other.id, 12_000, "Bobin", { at: w.starts[3]! });
    const windows = w.starts.flatMap((s) => [{ from: s, to: s + 1 }, { from: s + 1, to: s + 5 * HOUR_MS }, { from: s - 3 * DAY_MS, to: s }]);
    const read = readWindows(w.db, w.id, windows);
    for (const x of windows) expect(read(x)).toEqual(drinksOf(w, x.from, x.to));
    expect(readWindows(w.db, w.id, [])({ from: 0, to: NOW })).toEqual([]);
  });

  test("is read by the index on account and time, not by going through the drinks", () => {
    const { db } = setup();
    const plan = db
      .query(
        `EXPLAIN QUERY PLAN SELECT d.alcohol_mg FROM json_each('[[1,2]]') w CROSS JOIN drinks d
         WHERE d.user_id = 'a' AND d.created_at >= json_extract(w.value, '$[0]') AND d.created_at < json_extract(w.value, '$[1]')`,
      )
      .all() as { detail: string }[];
    expect(plan.map((p) => p.detail).join("\n")).toMatch(/SEARCH d USING .*\(user_id=\? AND created_at>\? AND created_at<\?\)/);
  });
});

describe("Calibrate", () => {
  /** Each reading by itself, as before the drinks were read together. */
  function reference(w: World) {
    const samples: FitSample[] = [];
    const items = w.services.calibration.list(w.id).map((o) => {
      const drinks = drinksOf(w, o.measuredAt - 3 * DAY_MS + 1, o.measuredAt);
      const comparisons = ALGORITHMS.map((a) => compare(a, o.body, drinks, o.measuredAt, o.permille));
      const c = comparisonBy(comparisons, DEFAULT_ALGORITHM)!;
      const session = sessionAt(drinks, o.measuredAt, SESSION_GAP_MS, c.estimate);
      if (samples.length < MAX_FIT_SAMPLES && session && isFittable(c, drinks, o.measuredAt)) {
        samples.push({ body: o.body, drinks, at: o.measuredAt, measured: o.permille, session: session.start });
      }
      return { ...o, session, comparisons };
    });
    return { items, samples, fit: fitPersonalModel(samples) };
  }

  for (const [evenings, readings, seed] of [[5, 10, 1], [60, 100, 2], [300, 1000, 3]] as const) {
    test(`${readings} readings: the same comparisons, sessions, fit and cross-validation as one by one`, () => {
      const w = history(evenings, readings, seed);
      const expected = reference(w);
      const { items, model } = w.services.calibration.overview(w.id);
      expect(items).toEqual(expected.items);
      expect(items.some((i) => i.comparisons[0]!.status === "ok")).toBe(true);
      expect(model).toMatchObject({
        samples: expected.samples.length,
        sessions: new Set(expected.samples.map((s) => s.session)).size,
        fitted: expected.fit.params,
        bound: expected.fit.bound,
        cv: expected.fit.cv,
      });
      expect(w.services.calibration.items(w.id)).toEqual(expected.items);
      expect(w.services.calibration.model(w.id)).toEqual(model);
      expect(w.services.calibration.evaluate(w.id, w.services.calibration.list(w.id)[7]!)).toEqual(expected.items[7]!);
    });
  }

  test("the page and a logged drink take as many queries with 1,000 readings as with 10", () => {
    const counts = [10, 100, 1000].map((readings) => {
      const w = history(Math.ceil(readings / 3), readings);
      expect(w.services.calibration.setModel(w.id, "calibrated", true)).toBe("ok");
      const { during } = countQueries(w.db);
      return {
        page: during(() => w.services.calibration.overview(w.id)),
        drink: during(() => w.services.drinks.add(w.id, 12_000, "Olut", { at: NOW })),
      };
    });
    // The readings, their drinks, the choice and the model in force.
    expect(counts.map((c) => c.page)).toEqual([4, 4, 4]);
    // The insert, the choice, the model in force, and the readings and their drinks in batches of 200
    // until the fit has its 100 usable ones: here the first batch, or with 1,000 readings two.
    expect(counts.map((c) => c.drink)).toEqual([5, 5, 7]);
  });

  test("readings the fit can't use don't hide older ones it can, past the first batch", () => {
    const w = history(30, 60);
    // 450 newer readings with no drinks before them
    const insert = w.db.query("INSERT INTO calibration_observations (user_id, measured_at, reading_enc, body_enc, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)");
    const before = w.services.calibration.model(w.id);
    const body = sealBody(w.crypto, "calibration_observations.body_enc", w.id, { weight: 70, height: 172, gender: "nainen" });
    const zero = sealReading(w.crypto, w.id, { value: 0, unit: "permille", breathRatio: null, permille: 0, deviceMaker: null, deviceModel: null });
    for (let i = 0; i < 450; i += 1) insert.run(w.id, NOW + 30 * DAY_MS + i, zero, body);
    expect(before.samples).toBeGreaterThan(5);
    expect(w.services.calibration.model(w.id)).toEqual(before);
  });

  test("a kept fit is never an old one: every change to what it is made from makes it anew", () => {
    const w = history(20, 40, 5);
    const { calibration, drinks, accounts } = w.services;
    const matches = () => {
      const { samples, fit } = reference(w);
      expect(calibration.model(w.id)).toMatchObject({ samples: samples.length, fitted: fit.params, cv: fit.cv });
    };
    matches();
    const usable = () => reference(w).samples[0]!;
    const forgotten = drinks.add(w.id, 9000, "Unohtunut", { at: usable().at - 90 * MINUTE_MS });
    matches();
    drinks.move(w.id, forgotten.id, usable().at - 150 * MINUTE_MS);
    matches();
    drinks.delete(w.id, forgotten.id);
    matches();
    const o = calibration.list(w.id).find((x) => x.measuredAt === usable().at)!;
    calibration.update(w.id, o.id, { measuredAt: o.measuredAt, value: 1.9, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
    matches();
    calibration.delete(w.id, o.id);
    matches();
    accounts.updateWeight(w.id, 90); // the readings keep the body data they were added with
    matches();
    calibration.deleteAll(w.id);
    expect(calibration.model(w.id)).toMatchObject({ samples: 0, fitted: null, canTry: false });
  });
});

describe("the mornings", () => {
  /** A night by itself: its own query, and the drinks before each moment picked out anew. */
  function reference(w: World, body: PersonBody, night: Night) {
    const drinks = drinksOf(w, night.from - 3 * DAY_MS, night.to);
    const own = drinks.filter((d) => d.createdAt >= night.from);
    let peak = 0;
    for (let t = own[0]?.createdAt ?? Infinity; t <= Math.min(night.to, NOW); t += 5 * MINUTE_MS) {
      peak = Math.max(peak, estimateFor(body, drinks.filter((d) => d.createdAt < t && d.createdAt > t - 3 * DAY_MS), t).permilles);
      if (t > own.at(-1)!.createdAt + 4 * HOUR_MS) break;
    }
    return { drinks: own.length, standardDrinks: own.reduce((s, d) => s + d.alcoholMg, 0) / 1000 / 12, peak: Math.round(peak * 100) / 100 };
  }

  function rated(nights: number) {
    const w = history(nights, 0, nights);
    for (const [i, s] of w.starts.entries()) w.services.hangovers.rate(w.id, nightOf(s).key, (i % 5) as HangoverRating);
    // one rated without drinks
    w.services.hangovers.rate(w.id, "2020-01-01", 0);
    return w;
  }

  test("the same numbers as night by night, with the model that was in force then", () => {
    const w = rated(120);
    // a model from the middle of the history on
    w.db.query("INSERT INTO bac_model_history (user_id, from_at, dose_factor, elimination_rate, model_version) VALUES (?, ?, 1.3, 0.12, '1')").run(w.id, w.starts[60]!);
    const body = w.services.accounts.get(w.id)!;
    const nights = w.services.hangovers.nights(body);
    expect(nights).toHaveLength(121);
    for (const n of nights) {
      const { drinks, standardDrinks, peak } = reference(w, body, nightByKey(n.night.key));
      expect({ key: n.night.key, drinks: n.drinks, peak: n.peak }).toEqual({ key: n.night.key, drinks, peak });
      expect(n.standardDrinks).toBeCloseTo(standardDrinks, 10);
    }
    expect(nights.map((n) => n.night.key)).toEqual(nights.map((n) => n.night.key).sort().reverse());
  });

  test("as many queries with 1,000 nights as with 10", () => {
    for (const nights of [10, 100, 1000]) {
      const w = rated(nights);
      const body = w.services.accounts.get(w.id)!;
      const { during } = countQueries(w.db);
      // the ratings, the last 30 days' drinks, and all the nights' drinks
      expect(during(() => expect(w.services.hangovers.nights(body).length).toBeGreaterThan(nights * 0.9))).toBe(3);
    }
  });
});

describe("a group", () => {
  test("is read with as many queries whatever its size, each member once, and their drinks as a query for each gives them", () => {
    for (const members of [1, 12, 60]) {
      const w = setup(NOW);
      const rnd = random(members);
      const ids = Array.from({ length: members }, (_, i) => w.services.accounts.register(tg(i + 1), { name: `Juoja ${i}`, weight: 60 + i, height: 170, gender: "mies" }).profile.id);
      for (const [i, id] of ids.entries()) {
        w.services.groups.join(id, -1, "Ryhmä");
        // some without drinks, some at the same moment, some older than the window and one exactly at its edge
        if (i % 4) for (let d = 0; d < 9; d += 1) w.services.drinks.add(id, 9000 + d, `Juoma ${d}`, { at: d < 2 ? NOW - HOUR_MS : NOW - Math.round(rnd() * 5 * DAY_MS) });
        if (i % 4 === 1) w.services.drinks.add(id, 9000, "Reuna", { at: NOW - 3 * DAY_MS });
      }
      const outsider = w.services.accounts.register(tg(999), { name: "muu", weight: 80, height: 180, gender: "mies" }).profile;
      w.services.drinks.add(outsider.id, 12_000, "Olut");
      const groupId = w.services.groups.groupIdsOf(ids[0]!)[0]!;
      const { during, rowsDuring } = countQueries(w.db);
      const read = () => w.services.groups.members(groupId);
      const all = read();
      expect(all.map((m) => m.userId)).toEqual(ids.toSorted());
      for (const m of all) {
        expect(m.drinks).toEqual(w.services.drinks.since(m.userId, NOW - 3 * DAY_MS).map(({ alcoholMg, createdAt }) => ({ alcoholMg, createdAt })));
        expect(m).toMatchObject({ name: `Juoja ${ids.indexOf(m.userId)}`, body: { weight: 60 + ids.indexOf(m.userId) } });
      }
      expect(during(read)).toBe(3); // the members, their drinks, their models
      expect(rowsDuring(read).read).toBe(members + all.reduce((sum, m) => sum + m.drinks.length, 0));
    }
  });

  test("goes from its members to their drinks by the index, not through everyone's latest", () => {
    const plan = setup()
      .db.query("EXPLAIN QUERY PLAN SELECT d.alcohol_mg FROM group_members m CROSS JOIN drinks d WHERE m.group_id = 'g' AND d.user_id = m.user_id AND d.created_at > 1")
      .all() as { detail: string }[];
    expect(plan.map((p) => p.detail).join("\n")).toMatch(/SEARCH m USING .*\(group_id=\?\)\nSEARCH d USING .*\(user_id=\? AND created_at>\?\)/);
  });
});
