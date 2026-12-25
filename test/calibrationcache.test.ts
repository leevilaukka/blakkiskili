// The remembered fit of the personal model (Calibration.fitOf) never shows: whatever changes, and
// in whatever order, Calibrate answers as a service that remembers nothing does. That one, on the
// same database, is the reference here.

import { describe, expect, test } from "bun:test";
import type { BodyProfile } from "../src/lib/alcomath.ts";
import { estimateWith } from "../src/lib/bac.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { Calibration, type Observation } from "../src/services/calibration.ts";
import { setup, tg } from "./helpers.ts";

const T0 = Date.parse("2026-11-06T18:00:00Z");
const BODY: BodyProfile = { weight: 80, height: 180, gender: "mies" };
const evening = (e: number) => T0 - (e + 1) * 2 * DAY_MS;

function random(seed: number) {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

type World = ReturnType<typeof setup>;
/** What a service with nothing remembered answers; it neither writes nor listens to the bus. */
const cold = (w: World, id: string) => new Calibration(w.services.deps).overview(id);
const warm = (w: World, id: string) => w.services.calibration.overview(id);
/** The remembered fits, for how many there are and whether one was used again. */
const kept = (w: World) => (w.services.calibration as unknown as { fits: Map<string, { of: string; fit: object }> }).fits;

const reading = (measuredAt: number, value: number) => ({ measuredAt, value: Math.round(value * 1000) / 1000, unit: "permille" as const, deviceMaker: null, deviceModel: null, notes: null });

/** An account with `evenings` evenings of three drinks and two readings each, `factor` above the default. */
function person(w: World, n: number, evenings = 4, factor = 1.25) {
  const { id } = w.services.accounts.register(tg(n), { name: `p${n}`, ...BODY }).profile;
  for (let e = 0; e < evenings; e += 1) {
    const drinks = [0, 1, 2].map((i) => ({ alcoholMg: 12_000 + e * 1000, createdAt: evening(e) + i * HOUR_MS }));
    for (const d of drinks) w.services.drinks.add(id, d.alcoholMg, "Olut", { at: d.createdAt });
    for (const h of [3, 3.5]) {
      const at = evening(e) + h * HOUR_MS;
      w.services.calibration.add(id, BODY, reading(at, estimateWith(BODY, drinks, at, { doseFactor: factor, eliminationRate: 0.15 }).permilles));
    }
  }
  return id;
}

describe("the remembered fit", () => {
  test("follows every change it depends on, and only those make a new one", () => {
    const w = setup(T0);
    const id = person(w, 1);
    const other = person(w, 2, 4, 1.1);
    const { drinks, calibration, accounts } = w.services;
    warm(w, other);
    const othersFit = kept(w).get(other)!.fit;
    const inFit = drinks.between(id, evening(1), evening(1) + HOUR_MS)[0]!;
    let added!: Observation;

    const steps: [what: string, change: () => unknown, refit: boolean][] = [
      ["nothing", () => {}, false],
      ["a drink now, after every reading", () => drinks.add(id, 12_000, "Olut"), false],
      ["a drink backdated before a reading", () => drinks.add(id, 12_000, "Olut", { at: evening(2) + 30 * MINUTE_MS }), true],
      ["a drink moved", () => drinks.move(id, inFit.id, inFit.createdAt + 15 * MINUTE_MS), true],
      ["a drink deleted", () => drinks.delete(id, inFit.id), true],
      ["a reading added", () => (added = calibration.add(id, BODY, reading(evening(3) + 4 * HOUR_MS, 0.7)) as Observation), true],
      ["a reading's value edited", () => calibration.update(id, added.id, reading(added.measuredAt, 0.9)), true],
      ["a reading's time edited", () => calibration.update(id, added.id, reading(added.measuredAt + 10 * MINUTE_MS, 0.9)), true],
      ["a reading's device only", () => calibration.update(id, added.id, { ...reading(added.measuredAt + 10 * MINUTE_MS, 0.9), deviceModel: "X" }), false],
      ["a reading deleted", () => calibration.delete(id, added.id), true],
      ["the weight (readings keep theirs)", () => accounts.updateWeight(id, 95), false],
      ["a reading with the new weight", () => calibration.add(id, accounts.get(id)!, reading(evening(3) + 3.25 * HOUR_MS, 0.6)), true],
      ["the own model chosen", () => calibration.setModel(id, "calibrated", true), false],
      ["the default chosen", () => calibration.setModel(id, "default"), false],
    ];
    for (const [what, change, refit] of steps) {
      warm(w, id);
      const before = kept(w).get(id)!.fit;
      change();
      w.clock.now += MINUTE_MS;
      expect([what, warm(w, id)]).toEqual([what, cold(w, id)]);
      expect([what, kept(w).get(id)!.fit !== before]).toEqual([what, refit]);
    }
    expect(kept(w).get(other)!.fit).toBe(othersFit);

    calibration.deleteAll(id);
    expect(warm(w, id)).toEqual(cold(w, id));
    expect(warm(w, id).model).toMatchObject({ fitted: null, samples: 0 });
  });

  test("any order of changes by three people: the answers of a service that remembers nothing", () => {
    for (const seed of [1, 2, 3, 4]) {
      const w = setup(T0);
      const rnd = random(seed);
      const pick = <X>(list: readonly X[]) => list[Math.floor(rnd() * list.length)];
      const { drinks, calibration, accounts } = w.services;
      const ids = [1, 2, 3].map((n) => person(w, n, 3, 1 + n / 10));
      for (let step = 0; step < 60; step += 1) {
        const id = pick(ids)!;
        const at = evening(Math.floor(rnd() * 3)) + Math.floor(rnd() * 5 * 60) * MINUTE_MS;
        const drink = pick(drinks.since(id, 0));
        const observation = pick(calibration.list(id));
        const change = Math.floor(rnd() * 8);
        if (change === 0) drinks.add(id, 6000 + Math.round(rnd() * 9000), "Olut", { at });
        else if (change === 1 && drink) drinks.delete(id, drink.id);
        else if (change === 2 && drink) drinks.move(id, drink.id, at);
        else if (change === 3) calibration.add(id, accounts.get(id)!, reading(at, rnd() * 1.5));
        else if (change === 4 && observation) calibration.update(id, observation.id, reading(at, rnd() * 1.5));
        else if (change === 5 && observation) calibration.delete(id, observation.id);
        else if (change === 6) accounts.updateWeight(id, 60 + Math.round(rnd() * 40));
        else calibration.setModel(id, pick(["default", "calibrated"] as const)!, rnd() < 0.5);
        w.clock.now += MINUTE_MS;
        for (const p of ids) expect(warm(w, p)).toEqual(cold(w, p));
        // What is in force is what the readings say now, never what an earlier state of them did.
        const { model } = warm(w, id);
        const used = model.choice === "calibrated" && (model.status === "ready" || (model.trial && model.canTry));
        expect(model.inUse && { doseFactor: model.inUse.doseFactor, eliminationRate: model.inUse.eliminationRate }).toEqual(used ? model.fitted : null);
      }
    }
  });

  test("a change rolled back leaves no fit of it behind", () => {
    const w = setup(T0);
    const id = person(w, 1);
    w.services.calibration.setModel(id, "calibrated", true);
    const before = warm(w, id);
    expect(() =>
      w.db.transaction(() => {
        w.services.drinks.add(id, 50_000, "Viina", { at: evening(1) + 90 * MINUTE_MS });
        expect(warm(w, id).model.fitted).not.toEqual(before.model.fitted);
        throw new Error("rolled back");
      })(),
    ).toThrow("rolled back");
    expect(warm(w, id)).toEqual(before);
    expect(warm(w, id)).toEqual(cold(w, id));
  });

  test("a deleted account's fit goes with it, and the same login starts from nothing", () => {
    const w = setup(T0);
    const id = person(w, 1);
    w.services.calibration.setModel(id, "calibrated", true);
    expect(kept(w).has(id)).toBe(true);
    w.services.accounts.delete(id);
    expect(kept(w).has(id)).toBe(false);
    expect(w.services.calibration.model(id)).toMatchObject({ choice: "default", samples: 0, fitted: null, inUse: null });
    expect(w.db.query("SELECT count(*) AS n FROM bac_model_history").get()).toEqual({ n: 0 });
    const again = w.services.accounts.register(tg(1), { name: "p1", ...BODY }).profile;
    expect(again.model ?? []).toEqual([]);
    expect(warm(w, again.id)).toMatchObject({ items: [], model: { choice: "default", fitted: null } });
  });

  test("more accounts than are remembered: still 500 at most, right answers, and one in use isn't pushed out", () => {
    const w = setup(T0);
    const regular = person(w, 1, 1);
    const passing = person(w, 2, 1);
    warm(w, regular);
    warm(w, passing);
    const first = kept(w).get(regular)!.fit;
    for (let n = 3; n < 560; n += 1) {
      warm(w, person(w, n, 1));
      if (n % 50 === 0) warm(w, regular);
    }
    expect(kept(w).size).toBe(500);
    expect(kept(w).has(passing)).toBe(false);
    expect(warm(w, passing)).toEqual(cold(w, passing));
    expect(kept(w).get(regular)?.fit).toBe(first);
  });
});
