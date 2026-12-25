// The morning after ("Aamut"): how a night felt the next day, rated by the person, next to what the
// night was in numbers. Optional and private: nothing asks unless the website's home page is open,
// and no group, screen or admin sees a rating. Pure and browser-safe.
//
// A night is the same as /yhteenveto's (recap.ts): noon to noon in TIME_ZONE, named by the date it
// begins on ("2026-12-19" is Saturday's night, into Sunday).

import { estimateFor, type PersonBody } from "./bac.ts";
import { lastClockTime, TIME_ZONE } from "./format.ts";
import { NIGHT_STARTS_AT } from "./recap.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, STANDARD_DRINK_GRAMS } from "./units.ts";
import type { DrinkSample } from "./alcomath.ts";

/** 0 fine … 4 awful. */
export const HANGOVER_RATINGS = [0, 1, 2, 3, 4] as const;
export type HangoverRating = (typeof HANGOVER_RATINGS)[number];
export const isHangoverRating = (v: unknown): v is HangoverRating => typeof v === "number" && (HANGOVER_RATINGS as readonly number[]).includes(v);
/** A rating at or above this is a bad morning, below it a good one (for the insight). */
export const BAD_FROM = 2;

/** The home page asks this long after the night's last drink at the earliest… */
export const ASK_AFTER_MS = 6 * HOUR_MS;
/** …and stops at midnight after the morning (the night's end at noon + 12 h). */
export const ASK_UNTIL_AFTER_END_MS = 12 * HOUR_MS;

/** Nights the page lists for rating without one yet: those of the last this many days. */
export const RECENT_DAYS = 30;

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isNightKey = (s: string) => {
  const m = KEY.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

let dateFormat: Intl.DateTimeFormat | null = null;
/** The date in TIME_ZONE, YYYY-MM-DD. */
function zoneDate(ms: number): string {
  dateFormat ??= new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  return dateFormat.format(new Date(ms));
}

export interface Night {
  key: string;
  /** Noon the night begins (inclusive) and noon the next day (exclusive). */
  from: number;
  to: number;
}

/** The night a moment belongs to. */
export function nightOf(t: number): Night {
  const from = lastClockTime(t, NIGHT_STARTS_AT, 0);
  return { key: zoneDate(from), from, to: nightStartAfter(from) };
}

/** The night named by its date. */
export function nightByKey(key: string): Night {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  // The day's last minute in UTC is still that day's afternoon or evening wherever TIME_ZONE is
  // (within ±11 h), so the latest noon before it is the day's own.
  const from = lastClockTime(Date.UTC(y, m - 1, d, 23, 59), NIGHT_STARTS_AT, 0);
  return { key, from, to: nightStartAfter(from) };
}

/** The noon after `noon` (23, 24 or 25 h later around the clocks changing). */
function nightStartAfter(noon: number): number {
  return lastClockTime(noon + DAY_MS + 2 * HOUR_MS, NIGHT_STARTS_AT, 0);
}

/** The night to ask about on the home page at `now`, given the drinks of the last two days (any order). */
export function nightToAsk(drinks: readonly DrinkSample[], now: number, rated: (key: string) => boolean): Night | null {
  // Still drinking (or just stopped): not the time.
  if (drinks.some((d) => d.createdAt <= now && d.createdAt > now - ASK_AFTER_MS)) return null;
  const tonight = nightOf(now);
  // (an hour back: lastClockTime allows a minute's slack, so a minute before noon is still that noon)
  for (const night of [tonight, nightOf(tonight.from - HOUR_MS)]) {
    if (now >= night.to + ASK_UNTIL_AFTER_END_MS) continue;
    const had = drinks.some((d) => d.createdAt >= night.from && d.createdAt < night.to && d.createdAt <= now);
    if (had) return rated(night.key) ? null : night;
  }
  return null;
}

/** Peaks are sampled this often. */
const PEAK_STEP_MS = 5 * MINUTE_MS;

export interface NightNumbers {
  drinks: number;
  standardDrinks: number;
  /** The highest estimate during the night, in ‰ (the person's own model where in force). */
  peak: number;
}

/**
 * What a night was: its drinks and the highest estimate. `drinks` must hold the night's drinks and
 * those of the 3 days before it (the estimate's window), in ascending time order.
 */
export function nightNumbers(body: PersonBody, drinks: readonly DrinkSample[], night: Night, now: number): NightNumbers {
  const inNight = drinks.filter((d) => d.createdAt >= night.from && d.createdAt < night.to);
  let peak = 0;
  if (inNight.length) {
    const end = Math.min(night.to, now);
    // From its first drink: the estimate can only rise while drinking, and the peak is under a few hours after the last.
    // The drinks before each moment, `drinks[first..next)`: both ends only move forward with the clock.
    let first = 0;
    let next = 0;
    let before: readonly DrinkSample[] = [];
    for (let t = inNight[0]!.createdAt; t <= end; t += PEAK_STEP_MS) {
      const [wasFirst, wasNext] = [first, next];
      while (next < drinks.length && drinks[next]!.createdAt < t) next += 1;
      while (first < next && drinks[first]!.createdAt <= t - 3 * DAY_MS) first += 1;
      if (first !== wasFirst || next !== wasNext) before = drinks.slice(first, next);
      peak = Math.max(peak, estimateFor(body, before, t).permilles);
      if (t > inNight.at(-1)!.createdAt + 4 * HOUR_MS) break;
    }
  }
  const grams = inNight.reduce((s, d) => s + d.alcoholMg, 0) / 1000;
  return { drinks: inNight.length, standardDrinks: grams / STANDARD_DRINK_GRAMS, peak: Math.round(peak * 100) / 100 };
}

// ---------- What the ratings say ----------

export interface RatedNight {
  rating: HangoverRating;
  peak: number;
  standardDrinks: number;
}

/** The insight needs this many rated nights with drinks, and this many good and bad ones among them. */
export const INSIGHT_MIN_NIGHTS = 6;
export const INSIGHT_MIN_EACH = 2;
/** A limit is told only if it sorts at least this share of the nights right. */
export const INSIGHT_MIN_ACCURACY = 0.75;
/**
 * And only if it clearly beats always guessing the commoner kind of morning, which is right most of
 * the time when bad ones are rare: by this many nights, and this share of those the guess gets
 * wrong. Tried on made-up nights: with ratings that had nothing to do with the drinking, a limit
 * showed in up to 86 % of cases before this, now in 7–16 % at 6–10 nights and none from 50.
 */
export const INSIGHT_MIN_GAIN = 2;
export const INSIGHT_MIN_GAIN_SHARE = 1 / 3;

export interface HangoverLimit {
  /** Bad mornings have mostly come after nights above this. */
  value: number;
  /** Nights the limit sorts right, of `total`. */
  right: number;
  total: number;
}

/**
 * The limit on `value` that best tells bad mornings (rating ≥ BAD_FROM) from good ones: a night
 * above it counts as bad. Halfway between the good night below and the bad one above, rounded to
 * `step`. Null without enough of both, or when no limit sorts them well enough
 * and clearly better than no limit at all.
 */
export function hangoverLimit(nights: readonly RatedNight[], value: (n: RatedNight) => number, step: number): HangoverLimit | null {
  const withDrinks = nights.filter((n) => n.standardDrinks > 0);
  const bad = withDrinks.filter((n) => n.rating >= BAD_FROM).map(value);
  const good = withDrinks.filter((n) => n.rating < BAD_FROM).map(value);
  if (withDrinks.length < INSIGHT_MIN_NIGHTS || bad.length < INSIGHT_MIN_EACH || good.length < INSIGHT_MIN_EACH) return null;
  let best: { limit: number; right: number } | null = null;
  for (const c of [...new Set(bad)].sort((a, b) => a - b)) {
    // bad from c up; the limit goes halfway down to the good night just below c
    const right = bad.filter((v) => v >= c).length + good.filter((v) => v < c).length;
    const below = good.filter((v) => v < c);
    const limit = below.length ? (Math.max(...below) + c) / 2 : c;
    if (!best || right > best.right) best = { limit, right };
  }
  const total = withDrinks.length;
  if (!best || best.right / total < INSIGHT_MIN_ACCURACY) return null;
  const gain = best.right - Math.max(bad.length, good.length);
  if (gain < INSIGHT_MIN_GAIN || gain < INSIGHT_MIN_GAIN_SHARE * Math.min(bad.length, good.length)) return null;
  // Every bad night at the lowest value: the "limit" would only say "any drinking", which tells nothing.
  if (good.every((v) => v >= best!.limit)) return null;
  return { value: Math.round(best.limit / step) * step, right: best.right, total };
}

export interface RatingAverage {
  rating: HangoverRating;
  nights: number;
  standardDrinks: number;
  peak: number;
}

/** Each rating's nights on average (only ratings given). */
export function ratingAverages(nights: readonly RatedNight[]): RatingAverage[] {
  return HANGOVER_RATINGS.flatMap((rating) => {
    const of = nights.filter((n) => n.rating === rating);
    if (!of.length) return [];
    const avg = (f: (n: RatedNight) => number) => of.reduce((s, n) => s + f(n), 0) / of.length;
    return [{ rating, nights: of.length, standardDrinks: avg((n) => n.standardDrinks), peak: avg((n) => n.peak) }];
  });
}
