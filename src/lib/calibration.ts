// Calibrate: breathalyzer measurements next to the estimate. Units, input checks, the comparison
// at one moment, the session it belongs to and error statistics. Pure functions, browser-safe
// (no Bun, process or node:), so a later Telegram command or a local account can use the same.
//
// A measurement isn't treated as the truth: the device, the conditions and the timing all add
// their own error, and the difference says only how far apart the two numbers are. The personal
// model (below) is fitted here, but only the account's choice puts it in use.

import { estimateAbsorbedAlcoholConcentration, type BodyProfile, type DrinkSample } from "./alcomath.ts";
import { algorithmKey, BLAKKISVUOHI_V1, drinksBefore, type BacAlgorithm, type PersonalParams } from "./bac.ts";
import { HOUR_MS, METABOLISM_RATE, MINUTE_MS } from "./units.ts";
import type { AlgorithmRef, BacUnit, CalibrationComparison, CalibrationSession, ErrorStats, PersonalBound } from "../../shared/api.ts";

export type { BacUnit };

/**
 * mg/l of breath to ‰: blood alcohol = breath alcohol × ratio. 2100:1 is the usual convention, but
 * devices and countries use 2000–2300 (Finnish law equates 0.22 mg/l with 0.5 ‰, about 2300), so
 * the ratio is kept with each reading.
 */
export const BREATH_RATIO = 2100;

/** The largest reading accepted in each unit (5 ‰: above it a reading is a typo, not a measurement). */
export const UNIT_MAX: Record<BacUnit, number> = { permille: 5, percent: 0.5, mg_l: 2.5 };
export const BAC_UNITS = Object.keys(UNIT_MAX) as BacUnit[];

export const isBacUnit = (u: unknown): u is BacUnit => typeof u === "string" && u in UNIT_MAX;

/** A reading in ‰. `ratio` only applies to mg/l. */
export function toPermille(value: number, unit: BacUnit, ratio = BREATH_RATIO): number {
  switch (unit) {
    case "permille":
      return value;
    case "percent":
      return value * 10; // g/100 ml → g/l
    case "mg_l":
      return (value * ratio) / 1000; // mg/l of breath → mg/l of blood → g/l
  }
}

/** Below this measurement (‰) a relative difference isn't shown: dividing by almost nothing. */
export const MIN_RELATIVE_PERMILLE = 0.2;
/** Aggregates (mean, mean and median absolute error) need at least this many measurements. */
export const MIN_STATS_SAMPLE = 3;
/** Nothing from before the original bot existed. */
export const OLDEST_MEASUREMENT = Date.parse("2015-01-01T00:00:00Z");
export const DEVICE_MAX = 60;
export const NOTES_MAX = 500;

export interface ObservationInput {
  measuredAt: number;
  value: number;
  unit: BacUnit;
  deviceMaker: string | null;
  deviceModel: string | null;
  notes: string | null;
}

export type ObservationError = "invalid_time" | "invalid_value" | "invalid_unit" | "invalid_device" | "invalid_notes";

/** Trimmed text of at most `max` characters, null when empty; undefined when it isn't acceptable. */
function optionalText(raw: unknown, max: number, multiline: boolean): string | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return undefined;
  const text = raw.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (!text) return null;
  if ([...text].length > max) return undefined;
  // Line breaks are fine in notes; other control and format characters never are.
  const control = multiline ? /(?!\n)[\p{Cc}\p{Cf}]/u : /[\p{Cc}\p{Cf}]/u;
  return control.test(text) ? undefined : text;
}

/** Checks a measurement as the server must (the browser's checks are only a convenience). */
export function parseObservation(raw: Record<string, unknown>, now: number): ObservationInput | ObservationError {
  const { measuredAt, value, unit } = raw;
  if (typeof measuredAt !== "number" || !Number.isSafeInteger(measuredAt) || measuredAt < OLDEST_MEASUREMENT || measuredAt > now + MINUTE_MS) {
    return "invalid_time";
  }
  if (!isBacUnit(unit)) return "invalid_unit";
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > UNIT_MAX[unit]) return "invalid_value";
  const deviceMaker = optionalText(raw.deviceMaker, DEVICE_MAX, false);
  const deviceModel = optionalText(raw.deviceModel, DEVICE_MAX, false);
  if (deviceMaker === undefined || deviceModel === undefined) return "invalid_device";
  const notes = optionalText(raw.notes, NOTES_MAX, true);
  if (notes === undefined) return "invalid_notes";
  return {
    // A few seconds ahead (the browser's clock) is the present.
    measuredAt: Math.min(measuredAt, now),
    value: Math.round(value * 1000) / 1000,
    unit,
    deviceMaker,
    deviceModel,
    notes,
  };
}

/**
 * A reading typed in a chat: "0,45", "0.45‰", "0,45 promillea", "0,045 %", "0,21 mg/l", each
 * optionally followed by the time it was taken ("klo 23.10" or "23:10"). ‰ when no unit is given.
 * The English words work too ("0.45 permille", "0.045 percent", "at 23:10").
 * Null when it doesn't look like one; the value's range is checked by parseObservation.
 */
export function parseReadingText(text: string): { value: number; unit: BacUnit; clock: { hour: number; minute: number } | null } | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(‰|promillea?|permille|%|prosenttia|percent|mg\s*\/\s*l)?(?:\s+(?:(?:klo|at)\s*)?(\d{1,2})[.:](\d{2}))?\s*$/i.exec(text);
  if (!m) return null;
  const unitText = (m[2] ?? "‰").toLowerCase();
  const unit: BacUnit = unitText.startsWith("mg") ? "mg_l" : unitText === "%" || unitText === "prosenttia" || unitText === "percent" ? "percent" : "permille";
  const hour = m[3] === undefined ? null : Number(m[3]);
  const minute = Number(m[4] ?? 0);
  if (hour !== null && (hour > 23 || minute > 59)) return null;
  return { value: Number(m[1]!.replace(",", ".")), unit, clock: hour === null ? null : { hour, minute } };
}

const ref = (a: BacAlgorithm): AlgorithmRef => ({ id: a.id, version: a.version, name: a.name });
const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** How far ahead the estimate is looked at to tell whether it is rising. */
const PHASE_STEP_MS = 5 * MINUTE_MS;
const EPS = 1e-9;

/**
 * `algorithm`'s estimate at the moment of a measurement of `measured` ‰, from the drinks before
 * that moment only (later ones are dropped here too, whatever the caller passes).
 */
export function compare(
  algorithm: BacAlgorithm,
  body: BodyProfile,
  drinks: readonly DrinkSample[],
  at: number,
  measured: number,
): CalibrationComparison {
  const used = drinksBefore(drinks, at, algorithm.windowMs);
  if (used.length === 0) {
    return { algorithm: ref(algorithm), status: "no_drinks", estimate: null, difference: null, relative: null, phase: null, drinks: 0 };
  }
  const estimate = algorithm.estimate(body, used, at);
  // Same drinks a moment later: is the estimate still rising (absorption) or falling?
  const later = algorithm.estimate(body, used, at + PHASE_STEP_MS);
  const phase = estimate <= EPS ? null : later > estimate ? "absorption" : "elimination";
  const difference = estimate - measured;
  return {
    algorithm: ref(algorithm),
    status: "ok",
    estimate: round3(estimate),
    difference: round3(difference),
    relative: measured >= MIN_RELATIVE_PERMILLE ? Math.round((difference / measured) * 1000) / 1000 : null,
    phase,
    drinks: used.length,
  };
}

/**
 * The drinking session a measurement at `at` belongs to: the run of drinks before it with no
 * pause of `gapMs` between them, if the last one is at most `gapMs` before the measurement or the
 * estimate is still above zero. `drinks` ascending.
 */
export function sessionAt(drinks: readonly DrinkSample[], at: number, gapMs: number, estimate: number | null): CalibrationSession | null {
  const before = drinks.filter((d) => d.createdAt < at);
  const last = before.at(-1);
  if (!last || (at - last.createdAt > gapMs && !(estimate !== null && estimate > EPS))) return null;
  let i = before.length - 1;
  while (i > 0 && before[i]!.createdAt - before[i - 1]!.createdAt <= gapMs) i -= 1;
  return { start: before[i]!.createdAt, end: last.createdAt, drinks: before.length - i };
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Mean error, mean and median absolute error of `differences`; only the count below MIN_STATS_SAMPLE. */
export function errorStats(differences: readonly number[], minSample = MIN_STATS_SAMPLE): ErrorStats {
  const n = differences.length;
  if (n < minSample || n === 0) return { n, meanError: null, meanAbsoluteError: null, medianAbsoluteError: null };
  const abs = differences.map(Math.abs).sort((a, b) => a - b);
  return {
    n,
    meanError: round3(differences.reduce((s, d) => s + d, 0) / n),
    meanAbsoluteError: round3(abs.reduce((s, d) => s + d, 0) / n),
    medianAbsoluteError: round3(median(abs)),
  };
}

/** The comparison of `algorithm` among a measurement's comparisons. */
export const comparisonBy = (comparisons: readonly CalibrationComparison[], algorithm: Pick<BacAlgorithm, "id" | "version">) =>
  comparisons.find((c) => algorithmKey(c.algorithm) === algorithmKey(algorithm));

// ---------- the personal model ----------
//
// Two numbers of the default calculation are fitted to the account's readings: how much each
// drink raises the curve (dose factor) and how fast it falls (burn rate). The method, version 1 of
// PERSONAL_MODEL:
//
// - Shrunk towards the default: each parameter has a prior centred on the default value, so a few
//   readings move it a little and many readings move it more. There is no jump at a threshold.
// - Robust: the loss is quadratic for residuals up to HUBER_K × READING_SD and linear beyond, so
//   one odd reading (alcohol left in the mouth, a faulty blow) pulls only so much.
// - Evenings count alike: an evening's readings share a weight of EVENING_WEIGHT readings, since
//   they share the evening's quirks (food, pace), which a single evening can't tell from a trait.
// - Held to ranges that are tighter on the side that lowers estimates (DOSE_RANGE, BURN_RANGE).
// - Offered only if it would have done better on evenings it wasn't fitted to (leave-evenings-out
//   cross-validation, by at least MIN_IMPROVEMENT and MIN_IMPROVEMENT_ABS), so it is rarely offered
//   because it fits noise. The settings were chosen with scripts/calibration-sim.ts.
//
// The readings are the breathalyzer's, and the model learns them as they are: a device that reads
// high makes the model read high. The ranges limit how far that goes; the texts say it.

/** Dose factor: at least 0.75, since a low factor lowers every estimate. */
export const DOSE_RANGE = { min: 0.75, max: 2 } as const;
/** Burn rate, ‰ an hour: at most 0.2, since fast burning lowers every estimate. People range about 0.1–0.25. */
export const BURN_RANGE = { min: 0.1, max: 0.2 } as const;
/** Prior: the log of the dose factor ~ N(0, DOSE_PRIOR_SD²), the burn rate ~ N(METABOLISM_RATE, BURN_PRIOR_SD²). */
export const DOSE_PRIOR_SD = 0.1;
export const BURN_PRIOR_SD = 0.02;
/** The spread (‰) of a reading around the truth assumed by the fit: device error and the model's own. */
export const READING_SD = 0.08;
/** Residuals beyond this many READING_SD count linearly (Huber). */
export const HUBER_K = 1.5;
/** An evening's readings count together as this many. */
export const EVENING_WEIGHT = 1;
/** A personal model needs at least this many usable readings… */
export const MIN_FIT_SAMPLES = 5;
/** …from at least this many evenings, so it can be tested on evenings it wasn't fitted to. */
export const MIN_FIT_SESSIONS = 2;
/** With this many usable readings the model can be tried before it is ready ("use anyway"). */
export const MIN_TRIAL_SAMPLES = 2;
/** Readings where the default estimate is below this (‰) aren't used: little to fit, mostly noise. */
export const MIN_FIT_ESTIMATE = 0.1;
/** Readings this soon after a drink aren't used: alcohol left in the mouth. */
export const MIN_FIT_MINUTES_AFTER_DRINK = 20;
/** The newest this many usable readings are fitted. */
export const MAX_FIT_SAMPLES = 100;
/** Cross-validation holds out evenings in at most this many groups. */
export const CV_FOLDS = 10;
/** On held-out evenings, the own model's error must be at least this much (a share) below the default's. */
export const MIN_IMPROVEMENT = 0.15;

/** The own model must also be at least this much (‰) better on held-out evenings: a share of a tiny error isn't worth it. */
export const MIN_IMPROVEMENT_ABS = 0.02;

export const DEFAULT_TUNING: FitTuning = {
  readingSd: READING_SD,
  doseSd: DOSE_PRIOR_SD,
  burnSd: BURN_PRIOR_SD,
  eveningWeight: EVENING_WEIGHT,
  minImprovement: MIN_IMPROVEMENT,
  minImprovementAbs: MIN_IMPROVEMENT_ABS,
};

/** One reading to fit: the drinks before it (any window), the body data stored with it, the reading in ‰ and its evening. */
export interface FitSample {
  body: BodyProfile;
  drinks: readonly DrinkSample[];
  at: number;
  measured: number;
  /** The start of its evening (sessionAt), which groups readings for weighting and cross-validation. */
  session: number;
}

/**
 * Whether a reading can be fitted: the default estimate was falling (readings while it rises
 * mostly measure timing), at least MIN_FIT_ESTIMATE, and the last drink was at least
 * MIN_FIT_MINUTES_AFTER_DRINK before it. `drinks`: the account's drinks before the reading.
 */
export function isFittable(c: CalibrationComparison, drinks: readonly DrinkSample[], at: number): boolean {
  if (c.status !== "ok" || c.phase !== "elimination" || c.estimate === null || c.estimate < MIN_FIT_ESTIMATE) return false;
  const last = drinks.reduce((latest, d) => (d.createdAt < at && d.createdAt > latest ? d.createdAt : latest), -Infinity);
  return at - last >= MIN_FIT_MINUTES_AFTER_DRINK * MINUTE_MS;
}

/**
 * Which limit `params` is at, if any: the dose factor at its floor (the readings are below the
 * estimates, which is the direction a device that reads low pushes), at its ceiling, or the burn
 * rate at either end. The dose factor is named first when both it and the burn rate are at a limit.
 */
export function boundOf(params: PersonalParams): PersonalBound | null {
  if (params.doseFactor <= DOSE_RANGE.min) return "low_dose";
  if (params.doseFactor >= DOSE_RANGE.max) return "high_dose";
  if (params.eliminationRate <= BURN_RANGE.min || params.eliminationRate >= BURN_RANGE.max) return "burn";
  return null;
}

export interface PersonalFit {
  params: PersonalParams;
  /** A parameter is at the edge of its range: the readings would have pushed it further. See `boundOf`. */
  bound: PersonalBound | null;
  /**
   * Leave-evenings-out: the mean, over evenings, of the mean absolute error (‰) of that evening's
   * readings, with the default model and with the model fitted without that evening.
   */
  cv: { default: number; calibrated: number; sessions: number } | null;
  /** The own model did better by at least MIN_IMPROVEMENT on held-out evenings (needs two evenings or more). */
  better: boolean;
}

/**
 * A reading prepared for fast fitting: the drinks the default algorithm would use, as hours, and
 * how much each has been absorbed by the reading (‰, dose factor 1). With those, the estimate for
 * any parameters is the loop of calculateEbac without its exponentials (the absorbed part is
 * proportional to the alcohol); test/calibration.test.ts checks it against calculateEbac.
 */
interface Prepared {
  hours: number[];
  absorbed: number[];
  at: number;
  measured: number;
  session: number;
}

function prepare(s: FitSample): Prepared {
  const drinks = drinksBefore(s.drinks, s.at, BLAKKISVUOHI_V1.windowMs);
  return {
    hours: drinks.map((d) => d.createdAt / HOUR_MS),
    absorbed: drinks.map((d) => estimateAbsorbedAlcoholConcentration(s.body, d.alcoholMg, (s.at - d.createdAt) / HOUR_MS)),
    at: s.at / HOUR_MS,
    measured: s.measured,
    session: s.session,
  };
}

function fastEstimate(p: Prepared, dose: number, rate: number): number {
  const first = p.hours[0];
  if (first === undefined) return 0;
  let absorbed = 0;
  let start = first;
  for (let j = 0; j < p.hours.length; j += 1) {
    const t = p.hours[j]!;
    if (absorbed - rate * (t - start) <= 0) {
      absorbed = 0;
      start = t;
    }
    absorbed += dose * p.absorbed[j]!;
  }
  return Math.max(absorbed - rate * Math.max(p.at - start, 0), 0);
}

/** The fitted estimate at a reading, for tests: what calculateEbac gives with the same parameters. */
export const fittedEstimate = (s: FitSample, params: PersonalParams) => fastEstimate(prepare(s), params.doseFactor, params.eliminationRate);

const huber = (x: number) => (Math.abs(x) <= HUBER_K ? (x * x) / 2 : HUBER_K * Math.abs(x) - (HUBER_K * HUBER_K) / 2);

/** The fit's settings; the constants above are the defaults (overridden only to compare settings, e.g. in scripts/calibration-sim.ts). */
export interface FitTuning {
  readingSd: number;
  doseSd: number;
  burnSd: number;
  eveningWeight: number;
  minImprovement: number;
  /** The own model must also be at least this much (‰) better on held-out evenings. */
  minImprovementAbs: number;
}

/** Weights: an evening's readings share at most `eveningWeight`. */
function weights(samples: readonly Prepared[], eveningWeight: number): number[] {
  const perSession = new Map<number, number>();
  for (const s of samples) perSession.set(s.session, (perSession.get(s.session) ?? 0) + 1);
  return samples.map((s) => {
    const n = perSession.get(s.session)!;
    return Math.min(n, eveningWeight) / n;
  });
}

/** The parameters minimising the penalised loss: a grid, refined twice around the best point. */
function optimise(samples: readonly Prepared[], t: FitTuning): PersonalParams {
  const w = weights(samples, t.eveningWeight);
  const loss = (dose: number, rate: number) => {
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i]!;
      sum += w[i]! * huber((fastEstimate(s, dose, rate) - s.measured) / t.readingSd);
    }
    const d = Math.log(dose) / t.doseSd;
    const r = (rate - METABOLISM_RATE) / t.burnSd;
    return sum + (d * d + r * r) / 2;
  };
  let best = { dose: 1, rate: METABOLISM_RATE, value: loss(1, METABOLISM_RATE) };
  const search = (dose0: number, dose1: number, doseStep: number, rate0: number, rate1: number, rateStep: number) => {
    const from = best;
    for (let dose = Math.max(DOSE_RANGE.min, dose0); dose <= Math.min(DOSE_RANGE.max, dose1) + 1e-9; dose += doseStep) {
      for (let rate = Math.max(BURN_RANGE.min, rate0); rate <= Math.min(BURN_RANGE.max, rate1) + 1e-9; rate += rateStep) {
        const d = Math.round(dose * 1000) / 1000;
        const r = Math.round(rate * 10000) / 10000;
        const value = loss(d, r);
        if (value < best.value - 1e-12) best = { dose: d, rate: r, value };
      }
    }
    return best !== from;
  };
  search(DOSE_RANGE.min, DOSE_RANGE.max, 0.05, BURN_RANGE.min, BURN_RANGE.max, 0.01);
  search(best.dose - 0.05, best.dose + 0.05, 0.01, best.rate - 0.01, best.rate + 0.01, 0.002);
  search(best.dose - 0.01, best.dose + 0.01, 0.002, best.rate - 0.002, best.rate + 0.002, 0.0005);
  search(best.dose - 0.002, best.dose + 0.002, 0.001, best.rate - 0.0005, best.rate + 0.0005, 0.0001);
  return { doseFactor: best.dose, eliminationRate: best.rate };
}

/** Mean, over evenings, of the mean absolute error of each evening's readings. */
function sessionMae(samples: readonly Prepared[], estimate: (s: Prepared) => number): Map<number, number> {
  const sums = new Map<number, { sum: number; n: number }>();
  for (const s of samples) {
    const e = sums.get(s.session) ?? { sum: 0, n: 0 };
    e.sum += Math.abs(estimate(s) - s.measured);
    e.n += 1;
    sums.set(s.session, e);
  }
  return new Map([...sums].map(([k, { sum, n }]) => [k, sum / n]));
}

const mean = (values: Iterable<number>) => {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    sum += v;
    n += 1;
  }
  return n === 0 ? 0 : sum / n;
};

/**
 * The account's own model from its usable readings (at least two evenings; the caller decides
 * when there are enough), with how it did on evenings held out of the fit.
 */
export function fitPersonalModel(samples: readonly FitSample[], tuning: Partial<FitTuning> = {}): PersonalFit {
  const t: FitTuning = { ...DEFAULT_TUNING, ...tuning };
  const prepared = samples.map(prepare);
  const params = optimise(prepared, t);

  const bound = boundOf(params);

  const sessions = [...new Set(prepared.map((s) => s.session))].sort((a, b) => a - b);
  if (sessions.length < 2) return { params, bound, cv: null, better: false };
  const folds = Math.min(CV_FOLDS, sessions.length);
  const fold = new Map(sessions.map((s, i) => [s, i % folds]));
  const heldOut = new Map<number, number>();
  for (let f = 0; f < folds; f += 1) {
    const train = prepared.filter((s) => fold.get(s.session) !== f);
    const test = prepared.filter((s) => fold.get(s.session) === f);
    const p = optimise(train, t);
    for (const [session, mae] of sessionMae(test, (s) => fastEstimate(s, p.doseFactor, p.eliminationRate))) heldOut.set(session, mae);
  }
  const cvDefault = mean(sessionMae(prepared, (s) => fastEstimate(s, 1, METABOLISM_RATE)).values());
  const cvCalibrated = mean(heldOut.values());
  return {
    params,
    bound,
    cv: { default: round3(cvDefault), calibrated: round3(cvCalibrated), sessions: sessions.length },
    better: cvCalibrated <= (1 - t.minImprovement) * cvDefault && cvDefault - cvCalibrated >= t.minImprovementAbs,
  };
}
