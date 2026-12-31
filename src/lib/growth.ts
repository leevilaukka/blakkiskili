// Whether people and groups stay, for the admin page's Kasvu tab: the definitions, and the sums from
// plain numbers (src/services/growth.ts reads them from the database).
//
// - Joined: the day the terms were accepted here. Not users.created_at, which an import from the
//   original bot sets to when that account was made.
// - Active: a person logged a drink, on the day they joined or later. For a group, two members or more
//   did on the same night (noon to noon) while in the group.
// - Came back after N days: active in the RETURN_DAYS days that begin N days after joining. Everyone
//   gets as long to come back, and nobody counts before that time is over.
//
// Bläkkiskili is for parties, so being away isn't leaving: those who don't log now are "quiet", and
// the later calendar months tell more than any day does.
//
// Days are whole numbers here: the Helsinki calendar's days since 1970, so the clocks changing never
// makes one too long or short.

import type { AdminCohort, AdminMonthSplit, AdminRate, AdminStaying } from "../../shared/api.ts";
import { GROWTH_DAYS, RATE_MIN } from "../../shared/api.ts";
import { TIME_ZONE, zoneMidnight } from "./format.ts";
import { NIGHT_STARTS_AT } from "./recap.ts";
import { DAY_MS } from "./units.ts";

/** How long people have to come back in, and how long a pause is before coming back is a return. */
export const RETURN_DAYS = 30;
/** Members with a drink on the same night that make a group active. */
export const GROUP_NIGHT_MEMBERS = 2;

const hourFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" });

/** The calendar day of a moment, and the day its noon-to-noon night began on. */
export function dayAndNight(ms: number): { day: number; night: number } {
  const p: Record<string, number> = {};
  for (const { type, value } of hourFormat.formatToParts(ms)) p[type] = Number(value);
  const day = Date.UTC(p.year!, p.month! - 1, p.day!) / DAY_MS;
  return { day, night: p.hour! < NIGHT_STARTS_AT ? day - 1 : day };
}

/** When a day begins. */
export function dayStart(day: number): number {
  const d = new Date(day * DAY_MS);
  return zoneMidnight(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Calendar months, counted from year 0. */
export function monthOf(day: number): number {
  const d = new Date(day * DAY_MS);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}
export const firstDayOf = (month: number) => Date.UTC(Math.floor(month / 12), month % 12, 1) / DAY_MS;
/** "2026-11", as account_deletions has it. */
export const monthKey = (month: number) => `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
/** The Monday of a day's week. 1970-01-01 was a Thursday. */
const mondayOf = (day: number) => day - ((((day + 3) % 7) + 7) % 7);

/** Someone, or a group: the day they came, and the days they were active, each once and in order. */
export interface Member {
  joined: number;
  days: readonly number[];
}

/** Whether any of the ascending `days` is from `from` to `to`, both included. */
export function anyWithin(days: readonly number[], from: number, to: number): boolean {
  let low = 0;
  let high = days.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (days[middle]! < from) low = middle + 1;
    else high = middle;
  }
  return low < days.length && days[low]! <= to;
}

const rate = (known: number, active: number): AdminRate => ({ known, active: known < RATE_MIN ? null : active });

/** How many came back in the RETURN_DAYS days that begin `after` days from joining, of those for whom they are over. */
export function cameBack(members: readonly Member[], after: number, today: number): AdminRate {
  const known = members.filter((m) => m.joined + after + RETURN_DAYS <= today);
  return rate(known.length, known.filter((m) => anyWithin(m.days, m.joined + after, m.joined + after + RETURN_DAYS - 1)).length);
}

/** The day from which cameBack gives a share, if nobody more joins; null when there are too few of them. */
export function knownFrom(members: readonly Member[], after: number): number | null {
  const last = members.map((m) => m.joined).sort((a, b) => a - b)[RATE_MIN - 1];
  return last === undefined ? null : last + after + RETURN_DAYS;
}

/** How many were active in a later calendar month than they joined in, of those whose first such month is over. */
export function cameBackLater(members: readonly Member[], today: number): AdminRate {
  const known = members.filter((m) => monthOf(m.joined) + 1 < monthOf(today));
  return rate(known.length, known.filter((m) => anyWithin(m.days, firstDayOf(monthOf(m.joined) + 1), today)).length);
}

/** Those who joined in the same `by`, oldest first; the empty ones are left out. */
export function cohorts(members: readonly Member[], by: "week" | "month", today: number, deletions: ReadonlyMap<string, number> = new Map()): AdminCohort[] {
  const startOf = (day: number) => (by === "week" ? mondayOf(day) : firstDayOf(monthOf(day)));
  const groups = new Map<number, Member[]>();
  for (const m of members) {
    const start = startOf(m.joined);
    const own = groups.get(start);
    if (own) own.push(m);
    else groups.set(start, [m]);
  }
  if (by === "month") {
    for (const key of deletions.keys()) {
      const start = Date.parse(`${key}-01`) / DAY_MS;
      if (!groups.has(start)) groups.set(start, []); // everyone who joined then has gone
    }
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([start, own]) => ({
      at: dayStart(start),
      n: own.length,
      deleted: by === "month" ? (deletions.get(monthKey(monthOf(start))) ?? 0) : 0,
      days: GROWTH_DAYS.map((after) => cameBack(own, after, today)),
      months:
        by === "month"
          ? Array.from({ length: Math.max(0, monthOf(today) - monthOf(start)) }, (_, i) => {
              const month = monthOf(start) + 1 + i;
              return own.length < RATE_MIN ? null : own.filter((m) => anyWithin(m.days, firstDayOf(month), firstDayOf(month + 1) - 1)).length;
            })
          : [],
    }));
}

/** Every month's active ones from `first` to today, by whether they were new, there the month before too, or back. */
export function monthSplit(members: readonly Member[], first: number, today: number): AdminMonthSplit {
  const from = monthOf(first);
  const count = monthOf(today) - from + 1;
  const months = Array.from({ length: count }, (_, i) => from + i);
  const split: AdminMonthSplit = { at: months.map((m) => dayStart(firstDayOf(m))), end: dayStart(firstDayOf(from + count)), joined: months.map(() => 0), kept: months.map(() => 0), returned: months.map(() => 0) };
  for (const m of members) {
    let before: number | null = null;
    for (const month of new Set(m.days.map(monthOf))) {
      const i = month - from;
      if (i >= 0 && i < count) split[month === monthOf(m.joined) ? "joined" : before === month - 1 ? "kept" : "returned"][i]! += 1;
      before = month;
    }
  }
  return split;
}

/** Everything the tab tells of both people and groups. */
export function staying(members: readonly Member[], first: number, today: number, deletions?: ReadonlyMap<string, number>): AdminStaying {
  const activeMonths: AdminStaying["activeMonths"] = [0, 0, 0, 0];
  let [active, quiet, never, returned] = [0, 0, 0, 0];
  for (const m of members) {
    if (!m.days.length) {
      never += 1;
      continue;
    }
    if (m.days.at(-1)! > today - RETURN_DAYS) active += 1;
    else quiet += 1;
    activeMonths[Math.min(4, new Set(m.days.map(monthOf)).size) - 1]! += 1;
    if (m.days.some((day, i) => i > 0 && day - m.days[i - 1]! > RETURN_DAYS)) returned += 1;
  }
  return {
    days: GROWTH_DAYS.map((after) => cameBack(members, after, today)),
    later: cameBackLater(members, today),
    months: cohorts(members, "month", today, deletions),
    split: monthSplit(members, first, today),
    active,
    quiet,
    never,
    activeMonths,
    returned,
  };
}

/** For each day from `first` to `today`: how many were active in the `length` days that end with it, each once. */
export function activeWithin(members: readonly Member[], length: number, first: number, today: number): number[] {
  const change = new Array<number>(today - first + 2).fill(0);
  for (const { days } of members) {
    let until = -Infinity; // the last day already counted for this one
    for (const day of days) {
      const from = Math.max(day, until + 1, first);
      const to = Math.min(day + length - 1, today);
      if (to < from) continue;
      change[from - first]! += 1;
      change[to + 1 - first]! -= 1;
      until = to;
    }
  }
  let n = 0;
  return change.slice(0, -1).map((c) => (n += c));
}
