// The time steps of the admin page's trend charts (Stats.trends): a range is cut into whole hours,
// days, weeks (from Monday) or months of TIME_ZONE, and the longer it is, the longer the steps.

import { zoneDay, zoneMidnight } from "./format.ts";
import { DAY_MS, HOUR_MS } from "./units.ts";
import type { AdminTrendStep } from "../../shared/api.ts";

export interface Buckets {
  step: AdminTrendStep;
  /** When each step starts, oldest first; the next one's start is its end. */
  at: number[];
  /** The end of the last step. */
  end: number;
}

/** The step a range is shown in: at most about a hundred points, and never finer than an hour. */
export function trendStep(from: number, to: number): AdminTrendStep {
  const days = (to - from) / DAY_MS;
  return days <= 4 ? "hour" : days <= 100 ? "day" : days <= 800 ? "week" : "month";
}

/** The steps that `from` (inclusive) to `to` (exclusive) touches, whole. */
export function trendBuckets(from: number, to: number, step: AdminTrendStep): Buckets {
  if (step === "hour") {
    const at: number[] = [];
    let end = from - (from % HOUR_MS);
    for (; end < to; end += HOUR_MS) at.push(end);
    return { step, at, end };
  }
  const { year, month, day } = zoneDay(from);
  // Monday is 0
  const weekday = (new Date(Date.UTC(year, month, day)).getUTCDay() + 6) % 7;
  const start = (i: number) =>
    step === "month" ? zoneMidnight(year, month + i, 1) : step === "week" ? zoneMidnight(year, month, day - weekday + 7 * i) : zoneMidnight(year, month, day + i);
  const at: number[] = [];
  let end = start(0);
  while (end < to) {
    at.push(end);
    end = start(at.length);
  }
  return { step, at, end };
}

/** The step `ms` is in, or -1 outside them all. */
export function bucketOf({ at, end }: Buckets, ms: number): number {
  if (ms >= end) return -1;
  let low = 0;
  let high = at.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at[middle]! <= ms) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
