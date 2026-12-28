// What was drunk per day, week or month (/api/v1/totals). A day is a night as everywhere else
// (hangover.ts): noon to noon in TIME_ZONE, named by the date it begins on, so a drink at 1 a.m.
// belongs to the evening before. Weeks begin on Monday. Pure and browser-safe.

import type { DrinkSample } from "./alcomath.ts";
import { nightByKey, nightOf } from "./hangover.ts";

export const PERIODS = ["day", "week", "month"] as const;
export type Period = (typeof PERIODS)[number];

export interface PeriodTotal {
  /** The first date of the period, YYYY-MM-DD. */
  from: string;
  drinks: number;
  alcoholMg: number;
}

/** The first dates of the latest `count` periods at `now`, the current one first. */
function periodStarts(by: Period, count: number, now: number): string[] {
  const [y, m, d] = nightOf(now).key.split("-").map(Number) as [number, number, number];
  // Calendar dates only, so UTC has no clocks to change.
  const monday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return Array.from({ length: count }, (_, i) => {
    const date = by === "month" ? Date.UTC(y, m - 1 - i, 1) : Date.UTC(y, m - 1, by === "week" ? d - monday - 7 * i : d - i);
    return new Date(date).toISOString().slice(0, 10);
  });
}

/** The latest `count` periods, the current one first, empty ones too. `drinksSince(t)`: the drinks from `t` on, ascending. */
export function periodTotals(by: Period, count: number, now: number, drinksSince: (t: number) => readonly DrinkSample[]): PeriodTotal[] {
  const totals = periodStarts(by, count, now).map((from) => ({ from, drinks: 0, alcoholMg: 0, starts: nightByKey(from).from }));
  let i = totals.length - 1;
  for (const { createdAt, alcoholMg } of drinksSince(totals[i]!.starts)) {
    while (i > 0 && createdAt >= totals[i - 1]!.starts) i -= 1;
    totals[i]!.drinks += 1;
    totals[i]!.alcoholMg += alcoholMg;
  }
  return totals.map(({ starts: _, ...total }) => total);
}
