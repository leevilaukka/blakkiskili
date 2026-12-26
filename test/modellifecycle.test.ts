// The personal model through its life (src/services/calibration.ts): taking it into use, going
// back, readings edited and deleted, the body data changed, the model no longer beating the default.
// Whatever happens, estimates of moments already past stay what they were.

import { describe, expect, test } from "bun:test";
import type { DrinkSample } from "../src/lib/alcomath.ts";
import { calculateEbac, type BodyProfile } from "../src/lib/alcomath.ts";
import { DEFAULT_PARAMS, drinksBefore, estimateFor, estimateWith, PERSONAL_MODEL, type PersonalParams } from "../src/lib/bac.ts";
import { BURN_RANGE, DOSE_RANGE, fitPersonalModel, type FitSample } from "../src/lib/calibration.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { modelHistory } from "../src/services/bacmodel.ts";
import { setup, tg } from "./helpers.ts";

const T0 = Date.parse("2026-11-06T18:00:00Z");
const BODY: BodyProfile = { weight: 80, height: 180, gender: "mies" };
const TRUTH: PersonalParams = { doseFactor: 1.25, eliminationRate: 0.15 };
const EVENINGS = 12;
const startOf = (evening: number) => T0 + evening * 2 * DAY_MS;
/** Three drinks an hour apart, a little more every other evening. */
const DRINKS: DrinkSample[] = Array.from({ length: EVENINGS }, (_, e) =>
  [12_000, 12_000, 15_000].map((mg, i) => ({ alcoholMg: mg * (1 + (e % 3) * 0.2), createdAt: startOf(e) + i * HOUR_MS })),
).flat();
const readingOf = (truth: PersonalParams, at: number) => Math.round(estimateWith(BODY, drinksBefore(DRINKS, at, 3 * DAY_MS), at, truth).permilles * 1000) / 1000;

function world() {
  const w = setup(startOf(3) - DAY_MS);
  const { id } = w.services.accounts.register(tg(1), { name: "alice", ...BODY }).profile;
  for (const d of DRINKS) w.services.drinks.add(id, d.alcoholMg, "Olut", { at: d.createdAt });
  const { calibration, accounts, drinks } = w.services;
  /** Two readings of an evening, of a body that works by `truth`. */
  const read = (evening: number, truth = TRUTH) =>
    [3, 3.5].map((h) => {
      const measuredAt = startOf(evening) + h * HOUR_MS;
      return calibration.add(id, accounts.get(id)!, { measuredAt, value: readingOf(truth, measuredAt), unit: "permille", deviceMaker: null, deviceModel: null, notes: null }) as { id: number; measuredAt: number };
    });
  const profile = () => accounts.get(id)!;
  const segments = () => modelHistory(w.services.deps, id).map((m) => ({ from_at: m.from, dose_factor: m.params?.doseFactor ?? null, elimination_rate: m.params?.eliminationRate ?? null, model_version: m.version }));
  /** The account's estimates every half hour up to `until`, as the charts and past nights work them out. */
  const past = (until: number) => {
    const body = profile();
    const all = drinks.since(id, 0);
    const out: number[] = [];
    for (let t = T0; t < until; t += 30 * MINUTE_MS) out.push(estimateFor(body, all.filter((d) => d.createdAt < t && d.createdAt > t - 3 * DAY_MS), t).permilles);
    return out;
  };
  return { ...w, id, calibration, read, profile, segments, past };
}

/** With the model chosen and in force after three evenings' readings. */
function chosen() {
  const w = world();
  for (const e of [0, 1, 2]) w.read(e);
  expect(w.calibration.setModel(w.id, "calibrated")).toBe("ok");
  expect(w.calibration.model(w.id)).toMatchObject({ status: "ready", choice: "calibrated" });
  return w;
}

describe("the personal model's life", () => {
  test("into use and back to the default: only from each moment on, and the past is the same after any number of switches", () => {
    const w = world();
    for (const e of [0, 1, 2]) w.read(e);
    const before = w.past(w.clock.now);
    w.calibration.setModel(w.id, "calibrated");
    expect(w.past(w.clock.now)).toEqual(before);
    w.clock.now = startOf(4) + 6 * HOUR_MS; // two evenings later
    const calibrated = w.past(w.clock.now);
    expect(calibrated.slice(0, before.length)).toEqual(before);
    expect(calibrated).not.toEqual(calibrated.map((_, i) => calculateEbac(BODY, DRINKS.filter((d) => d.createdAt < T0 + i * 30 * MINUTE_MS && d.createdAt > T0 + i * 30 * MINUTE_MS - 3 * DAY_MS), T0 + i * 30 * MINUTE_MS).permilles));
    w.calibration.setModel(w.id, "default");
    expect(w.past(w.clock.now)).toEqual(calibrated);
    w.clock.now += DAY_MS;
    w.calibration.setModel(w.id, "calibrated");
    w.calibration.setModel(w.id, "default");
    w.calibration.setModel(w.id, "calibrated");
    expect(w.past(startOf(4) + 6 * HOUR_MS)).toEqual(calibrated);
    // switching to and fro at one moment leaves one segment for it
    expect(new Set(w.segments().map((s) => s.from_at)).size).toBe(w.segments().length);
  });

  test("a deleted or edited reading changes the model from now on, not the evenings it was in force", () => {
    const w = chosen();
    const first = w.segments();
    w.clock.now = startOf(3) + 6 * HOUR_MS;
    const lived = w.past(w.clock.now);
    const [reading] = w.calibration.list(w.id);
    w.calibration.update(w.id, reading!.id, { measuredAt: reading!.measuredAt, value: reading!.value + 0.15, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
    expect(w.segments()).toHaveLength(2);
    expect(w.segments()[0]).toEqual(first[0]!);
    expect(w.segments()[1]!.from_at).toBe(w.clock.now);
    expect(w.past(w.clock.now)).toEqual(lived);
    w.clock.now += HOUR_MS;
    w.calibration.delete(w.id, reading!.id);
    expect(w.segments()).toHaveLength(3);
    expect(w.past(startOf(3) + 6 * HOUR_MS)).toEqual(lived);
    // What is in force is what the readings left give, not what the deleted one did.
    const { fitted, inUse } = w.calibration.model(w.id);
    expect(inUse).toMatchObject(fitted!);
  });

  test("all readings deleted: the default from now on, the choice kept", () => {
    const w = chosen();
    w.clock.now += HOUR_MS;
    w.calibration.deleteAll(w.id);
    expect(w.segments().at(-1)).toMatchObject({ from_at: w.clock.now, dose_factor: null, model_version: null });
    expect(w.calibration.model(w.id)).toMatchObject({ choice: "calibrated", inUse: null, fitted: null, status: "need_more" });
  });

  test("changed body data: the readings keep theirs, so the fit stays", () => {
    const w = chosen();
    const { fitted, cv } = w.calibration.model(w.id);
    const comparisons = w.calibration.items(w.id);
    w.clock.now += HOUR_MS;
    w.services.accounts.updateWeight(w.id, 95);
    expect(w.calibration.model(w.id)).toMatchObject({ fitted, cv });
    expect(w.calibration.items(w.id)).toEqual(comparisons);
    expect(w.segments()).toHaveLength(1);
    // The model is relative to the body, so the new weight counts in the estimates made with it.
    const at = startOf(3) + 3 * HOUR_MS;
    const drinks = drinksBefore(DRINKS, at, 3 * DAY_MS);
    expect(estimateFor(w.profile(), drinks, at)).toEqual(estimateWith({ ...BODY, weight: 95 }, drinks, at, fitted));
  });

  test("the own model no longer better: the default from then on, and the own one again if it recovers", () => {
    const w = chosen();
    const lived = w.past(w.clock.now);
    // From here on the readings are as the default model says.
    for (const e of [3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      w.clock.now = startOf(e) + 5 * HOUR_MS;
      w.read(e, DEFAULT_PARAMS);
    }
    const m = w.calibration.model(w.id);
    expect(m).toMatchObject({ status: "no_better", choice: "calibrated", trial: false, inUse: null });
    expect(m.fitted).not.toBeNull(); // there is one, and it isn't used
    expect(w.segments().at(-1)!.dose_factor).toBeNull();
    expect(w.past(startOf(3) - DAY_MS)).toEqual(lived);
    w.clock.now += HOUR_MS;
    for (const o of w.calibration.list(w.id).filter((o) => o.measuredAt > startOf(3))) w.calibration.delete(w.id, o.id);
    expect(w.calibration.model(w.id)).toMatchObject({ status: "ready", inUse: { since: w.clock.now } });
  });

  test("tried before it is ready: needs a fit, is marked as a trial, and stays within the ranges", () => {
    const w = world();
    expect(w.calibration.setModel(w.id, "calibrated", true)).toBe("not_ready");
    expect(w.segments()).toEqual([]);
    // Readings far off either way: the estimates may not follow them outside the ranges.
    for (const [value, evening] of [[4.5, 0], [0, 1]] as const) {
      const w = world();
      for (const h of [3, 3.2, 3.4]) {
        w.calibration.add(w.id, BODY, { measuredAt: startOf(evening) + h * HOUR_MS, value, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
      }
      expect(w.calibration.setModel(w.id, "calibrated")).toBe("not_ready");
      expect(w.calibration.setModel(w.id, "calibrated", true)).toBe("ok");
      const { trial, inUse, status } = w.calibration.model(w.id);
      expect({ trial, status }).toEqual({ trial: true, status: "need_more" });
      expect(inUse!.doseFactor).toBeWithin(DOSE_RANGE.min, DOSE_RANGE.max + 1e-9);
      expect(inUse!.eliminationRate).toBeWithin(BURN_RANGE.min, BURN_RANGE.max + 1e-9);
      for (const p of w.past(startOf(5))) expect(Number.isFinite(p) && p >= 0).toBe(true);
    }
  });

  test("a segment from an older fitting version keeps its numbers and its label", () => {
    const w = world();
    w.db.query("INSERT INTO bac_model_history (user_id, from_at, dose_factor, elimination_rate, model_version) VALUES (?, ?, 1.4, 0.11, '0')").run(w.id, startOf(1));
    w.db.query("UPDATE users SET bac_model = 'calibrated' WHERE id = ?").run(w.id);
    const until = startOf(2) + 6 * HOUR_MS;
    const lived = w.past(until);
    for (const e of [0, 1, 2]) w.read(e); // refitted by the present version
    expect(w.segments().map((s) => s.model_version)).toEqual(["0", ...w.segments().slice(1).map(() => PERSONAL_MODEL.version as string | null)].map((v, i) => (w.segments()[i]!.dose_factor === null ? null : v)));
    expect(w.segments()[0]).toMatchObject({ dose_factor: 1.4, model_version: "0" });
    expect(w.past(until)).toEqual(lived);
    expect(w.calibration.items(w.id)[0]!.comparisons.map((c) => `${c.algorithm.id}@${c.algorithm.version}`)).toEqual(["blakkisvuohi@1"]);
    const history = (w.services.accounts.exportGdpr(w.id)!["account.json"] as { account: { estimateModelHistory: { modelVersion: string | null }[] } }).account.estimateModelHistory;
    expect(history[0]!.modelVersion).toBe("0");
  });

  test("cross-validation: an evening's readings never take part in the fit they are tested on", () => {
    const sample = (evening: number, h: number, measured: number): FitSample => {
      const at = startOf(evening) + h * HOUR_MS;
      return { body: BODY, drinks: drinksBefore(DRINKS, at, 3 * DAY_MS), at, measured, session: startOf(evening) };
    };
    const at = (e: number, h: number) => startOf(e) + h * HOUR_MS;
    const samples = [0, 1, 2, 3].flatMap((e) => [3, 3.5].map((h) => sample(e, h, readingOf(TRUTH, at(e, h)) + (e === 2 ? 0.2 : 0))));
    // By hand: fit without the evening, then its error (at most CV_FOLDS evenings, so one a fold).
    const errors = [0, 1, 2, 3].map((e) => {
      const { params } = fitPersonalModel(samples.filter((s) => s.session !== startOf(e)));
      const own = samples.filter((s) => s.session === startOf(e));
      return own.reduce((sum, s) => sum + Math.abs(estimateWith(BODY, s.drinks, s.at, params).permilles - s.measured), 0) / own.length;
    });
    const held = Math.round((errors.reduce((a, b) => a + b, 0) / errors.length) * 1000) / 1000;
    const { cv, params } = fitPersonalModel(samples);
    expect(cv!.calibrated).toBe(held);
    // With the evening left in, the error would look smaller: that would be the leak.
    const leaked = samples.reduce((sum, s) => sum + Math.abs(estimateWith(BODY, s.drinks, s.at, params).permilles - s.measured), 0) / samples.length;
    expect(leaked).toBeLessThan(held);
  });
});
