// BAC estimation algorithms, by identifier and version, for comparisons that must say which
// algorithm produced a number (Calibrate, src/lib/calibration.ts).
//
// The bot's own estimate is calculateEbac in alcomath.ts, reached through estimateFor (below),
// which applies a person's own model only from when they took it into use; for everyone else,
// and before that, it is calculateEbac exactly. Nothing here changes the default calculation.
// A registered version is frozen: its behaviour
// (including which drinks it is given) never changes, so an earlier comparison can be computed
// again with the same result from the same inputs. Changing anything means a new version next to
// the old one. test/calibration.test.ts pins the numbers.
//
// Alkometriikka's "Arvioidut promillet" is a single-drink peak (Widmark, everything drunk at
// once, no time), not an estimate at a moment in time, so it can't be compared with a measurement
// and isn't registered. Browser-safe like the rest of src/lib.

import { calculateEbac, type BodyProfile, type DrinkSample, type Ebac } from "./alcomath.ts";
import { DAY_MS, METABOLISM_RATE } from "./units.ts";

export interface BacAlgorithm {
  /** Stable identifier, never reused for a different method. */
  id: string;
  /** Frozen once released; a change in behaviour gets a new version. */
  version: string;
  /** Shown to users. */
  name: string;
  /** What it is, in a sentence, for the website (Finnish, with English in `descriptionEn` and Swedish in `descriptionSv`). */
  description: string;
  descriptionEn: string;
  descriptionSv: string;
  /** How far before a moment it looks for drinks; with none there, there is nothing to compare. */
  windowMs: number;
  /**
   * The estimate in ‰ at `at`. `drinks` is the person's history in ascending time order; the
   * algorithm itself picks what it uses, and must never look at drinks at or after `at`.
   */
  estimate(body: BodyProfile, drinks: readonly DrinkSample[], at: number): number;
}

/** The drinks an estimate at `at` may use: before `at` (never at or after it), within `windowMs`. */
export function drinksBefore(drinks: readonly DrinkSample[], at: number, windowMs: number): DrinkSample[] {
  return drinks.filter((d) => d.createdAt < at && d.createdAt > at - windowMs);
}

/**
 * The original Bläkkisvuohi estimate (alcomath.ts, unchanged), over the drinks of the 3 days
 * before the moment, as the bot's own estimate (Drinks.ebacFor) and the charts (chart.ts) use it.
 * The window and the strict "before" are part of this version: calculateEbac given a later drink
 * would start a new session from it and answer 0.
 */
export const BLAKKISVUOHI_V1: BacAlgorithm = {
  id: "blakkisvuohi",
  version: "1",
  name: "Bläkkisvuohi",
  description: "Alkuperäisen Bläkkisvuohen laskenta (Widmarkin kaava imeytymisellä), kuten Bläkkiskilin omat arviot.",
  descriptionEn: "The original Bläkkisvuohi calculation (the Widmark formula with absorption), as Bläkkiskili's own estimates.",
  descriptionSv: "Den ursprungliga Bläkkisvuohi-beräkningen (Widmarks formel med absorption), som Bläkkiskilis egna uppskattningar.",
  windowMs: 3 * DAY_MS,
  estimate: (body, drinks, at) => calculateEbac(body, drinksBefore(drinks, at, 3 * DAY_MS), at).permilles,
};

/** An algorithm's description in a language ("fi", "en" or "sv"). */
export const algorithmDescription = (a: BacAlgorithm, locale: string): string =>
  locale === "en" ? a.descriptionEn : locale === "sv" ? a.descriptionSv : a.description;

/** Every algorithm comparisons are made with, the default first. */
export const ALGORITHMS: readonly BacAlgorithm[] = [BLAKKISVUOHI_V1];

/** The algorithm the bot's estimates use. */
export const DEFAULT_ALGORITHM = BLAKKISVUOHI_V1;

/** "blakkisvuohi@1" */
export const algorithmKey = (a: Pick<BacAlgorithm, "id" | "version">) => `${a.id}@${a.version}`;

export function findAlgorithm(id: string, version: string): BacAlgorithm | undefined {
  return ALGORITHMS.find((a) => a.id === id && a.version === version);
}

// ---------- the personal (calibrated) model ----------

/**
 * A person's own model: the default calculation with two of its numbers fitted to their readings
 * (src/lib/calibration.ts fitPersonalModel). Everything else (absorption, sessions, being sober at
 * 0) stays as in calculateEbac.
 */
export interface PersonalParams {
  /** Multiplies each drink's alcohol: how high the curve rises (the body water the alcohol spreads into). */
  doseFactor: number;
  /** Burning in ‰ an hour, in place of METABOLISM_RATE. */
  eliminationRate: number;
}

/** From `from` (epoch ms) on, the account's estimates use `params`; null is the default model. */
export interface ModelSegment {
  from: number;
  params: PersonalParams | null;
}

/**
 * Body data plus the account's model history, ascending by `from`. An estimate for a moment uses
 * the segment in force at that moment, so taking a model into use, a refit or going back to the
 * default changes only the estimates from then on, never earlier ones. Missing or empty: always
 * the default model, numerically identical to calculateEbac.
 */
export interface PersonBody extends BodyProfile {
  model?: readonly ModelSegment[];
}

/** The personal model, as a label names it. `version` is the fitting method, recorded with every segment. */
export const PERSONAL_MODEL = { id: "blakkisvuohi-personal", version: "1", name: "Oma kalibroitu malli" } as const;

/** The default model's parameters, as PersonalParams. */
export const DEFAULT_PARAMS: PersonalParams = { doseFactor: 1, eliminationRate: METABOLISM_RATE };

/** The parameters in force at `at`: those of the last segment starting at or before it. */
export function paramsAt(model: readonly ModelSegment[] | undefined, at: number): PersonalParams | null {
  let params: PersonalParams | null = null;
  for (const s of model ?? []) {
    if (s.from > at) break;
    params = s.params;
  }
  return params;
}

/** `drinks` with their alcohol multiplied by `factor` (the same array when there is nothing to do). */
export function scaleDrinks<D extends DrinkSample>(drinks: readonly D[], factor: number | null | undefined): readonly D[] {
  if (factor === null || factor === undefined || factor === 1) return drinks;
  return drinks.map((d) => ({ ...d, alcoholMg: d.alcoholMg * factor }));
}

/** calculateEbac with `params` (null: exactly calculateEbac). */
export function estimateWith(body: BodyProfile, drinks: readonly DrinkSample[], now: number, params: PersonalParams | null): Ebac {
  if (params === null) return calculateEbac(body, drinks, now);
  return calculateEbac(body, scaleDrinks(drinks, params.doseFactor), now, params.eliminationRate);
}

/**
 * A person's estimate at `now` over the drinks as given (the caller picks the window), with the
 * model in force at `now`. Every estimate of an account goes through here.
 */
export function estimateFor(body: PersonBody, drinks: readonly DrinkSample[], now: number): Ebac {
  return estimateWith(body, drinks, now, paramsAt(body.model, now));
}
