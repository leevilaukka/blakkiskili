// The logbook's nights (drinking sessions) as wholes: when each began and ended, what was drunk and
// how high the estimate rose, whatever part of it the logbook's filter or page shows. Pure and
// browser-safe: the server (services/drinks.ts) and local accounts (web/src/lib/local/core.ts) use it.

import type { DrinkNight } from "../../shared/api.ts";
import type { DrinkSample } from "./alcomath.ts";
import type { PersonBody } from "./bac.ts";
import { historyPeak } from "./chart.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, toStandardDrinks } from "./units.ts";

/** A pause this long ends a drinking session ("this evening"). */
export const SESSION_GAP_MS = 6 * HOUR_MS;

/**
 * How far back drinks are considered for the current estimate. The original summed the
 * whole history; a drinking session that is still not burned after 3 days doesn't exist.
 */
export const EBAC_WINDOW_MS = 3 * DAY_MS;

/** A session is a run of drinks with pauses under 6 h; this keeps a request from asking for months of samples. */
export const MAX_SESSION_CHART_MS = 7 * DAY_MS;

/** The stretch a past session's curve covers: from an hour before the first drink until the estimate is long gone, never past now. */
export const sessionSpan = (first: number, last: number, now: number) => ({ from: first - HOUR_MS, to: Math.min(last + 12 * HOUR_MS, now) });

/** A logged drink can't be moved to before this: a mistyped year. */
const EARLIEST_DRINK = Date.UTC(2000, 0, 1);

/** The time a drink may be moved to (never ahead of the clock), or null if it is no good. */
export function movedTime(at: unknown, now: number): number | null {
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < EARLIEST_DRINK || at > now + MINUTE_MS) return null;
  return Math.min(at, now);
}

/** Where the drinks after `t` begin in `drinks` (ascending). */
function firstAfter(drinks: readonly DrinkSample[], t: number): number {
  let low = 0;
  let high = drinks.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (drinks[mid]!.createdAt <= t) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The nights the drinks at `times` belong to, newest first. `drinks` is the person's history in
 * ascending order: those nights whole, and the EBAC_WINDOW_MS before the first of them.
 */
export function nightsOf(body: PersonBody, drinks: readonly (DrinkSample & { kcal: number | null })[], times: readonly number[], now: number): DrinkNight[] {
  const wanted = new Set(times);
  const nights: DrinkNight[] = [];
  let i = 0;
  while (i < drinks.length) {
    let j = i + 1;
    while (j < drinks.length && drinks[j]!.createdAt - drinks[j - 1]!.createdAt <= SESSION_GAP_MS) j += 1;
    const own = drinks.slice(i, j);
    i = j;
    if (!own.some((d) => wanted.has(d.createdAt))) continue;
    const start = own[0]!.createdAt;
    const end = own.at(-1)!.createdAt;
    const span = sessionSpan(start, end, now);
    nights.push({
      start,
      end,
      count: own.length,
      standardDrinks: toStandardDrinks(own.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
      kcal: own.reduce((sum, d) => sum + (d.kcal ?? 0), 0),
      peak:
        end - start > MAX_SESSION_CHART_MS
          ? null
          : historyPeak(body, drinks.slice(firstAfter(drinks, start - EBAC_WINDOW_MS), firstAfter(drinks, span.to)), span),
    });
  }
  return nights.reverse();
}
