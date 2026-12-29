// Text formatting helpers. All bot messages use Telegram HTML parse mode.

import { HOUR_MS, roundTo } from "./units.ts";

// The website's local accounts run chart.ts (and so this file) in the browser, which has no `process`.
export const TIME_ZONE = (typeof process !== "undefined" && process.env.TZ) || "Europe/Helsinki";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** escapeHtml for a double-quoted attribute value, where a quote would end it. */
export const escapeAttribute = (s: string) => escapeHtml(s).replace(/"/g, "&quot;");

/**
 * Fills {placeholders}. Values are HTML-escaped unless wrapped with raw(), so user
 * supplied text (names, drink descriptions) can never inject markup.
 */
export function fmt(template: string, values: Record<string, string | number | Raw>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const v = values[key];
    if (v === undefined) return match;
    if (v instanceof Raw) return v.html;
    return escapeHtml(String(v));
  });
}

export class Raw {
  constructor(readonly html: string) {}
}
export const raw = (html: string) => new Raw(html);

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parts(ms: number) {
  const out: Record<string, string> = {};
  for (const part of partsFormatter.formatToParts(new Date(ms))) out[part.type] = part.value;
  // Finnish style: 6.11. rather than 06.11.
  out.day = String(Number(out.day));
  out.month = String(Number(out.month));
  return out;
}

/** How far ahead of UTC the wall clock of TIME_ZONE is at `ms`, in ms. */
function zoneOffset(ms: number): number {
  const p = parts(ms);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - (ms - (ms % 60_000));
}

/** The calendar day in TIME_ZONE at `ms`; `month` from 0, as in Date. */
export function zoneDay(ms: number): { year: number; month: number; day: number } {
  const p = parts(ms);
  return { year: Number(p.year), month: Number(p.month) - 1, day: Number(p.day) };
}

/** When a day begins in TIME_ZONE; `month` from 0, and a day or month past the end runs on to the next, as in Date.UTC. */
export function zoneMidnight(year: number, month: number, day: number): number {
  const wall = Date.UTC(year, month, day);
  // Twice, for the day the clocks change.
  return wall - zoneOffset(wall - zoneOffset(wall));
}

/**
 * The latest moment at or before `now` (give or take a minute) when the clock in TIME_ZONE showed
 * hour:minute: today, or yesterday if that is still ahead. Typed times ("klo 23.10") mean this.
 */
export function lastClockTime(now: number, hour: number, minute: number): number {
  const p = parts(now);
  for (const back of [0, 1]) {
    const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) - back, hour, minute);
    // Twice, for the day the clocks change.
    let t = wall - zoneOffset(wall);
    t = wall - zoneOffset(t);
    if (t <= now + 60_000) return t;
    // The hour the clocks went back over came twice: the first of them may be behind though the second isn't.
    const first = t - HOUR_MS;
    if (first <= now + 60_000 && first + zoneOffset(first) === wall) return first;
  }
  throw new Error("unreachable: yesterday at any time is in the past");
}

/** "21:05" */
export function hhmm(ms: number): string {
  const p = parts(ms);
  return `${p.hour}:${p.minute}`;
}

/** "5.11." */
export function shortDate(ms: number): string {
  const p = parts(ms);
  return `${p.day}.${p.month}.`;
}

const WEEKDAYS = ["sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"];

/** "perjantai" (in TIME_ZONE) */
export function weekday(ms: number): string {
  const p = parts(ms);
  return WEEKDAYS[new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay()]!;
}

/** "5.11.2026" */
export function longDate(ms: number): string {
  const p = parts(ms);
  return `${p.day}.${p.month}.${p.year}`;
}

/** "5.11.2026 21:05" */
export function dateTime(ms: number): string {
  const p = parts(ms);
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

/** Two decimals the way the original printed permilles: 0.5, 1.23, 0 */
export function num(n: number, decimals = 2): string {
  return String(roundTo(n, decimals));
}

/** Splits fractional hours into "Xh YYmin" parts like the original. */
export function hoursMinutes(hoursFloat: number): { hours: number; minutes: string } {
  const hours = Math.floor(hoursFloat);
  const minutes = ("0" + Math.ceil((hoursFloat - hours) * 60)).slice(-2);
  return { hours, minutes };
}

export interface ListedDrink {
  description: string;
  createdAt: number;
}

/** "21:05 🍺 33cl 4.7%" lines, optionally with day headers. Returns escaped HTML. */
export function drinkList(drinks: readonly ListedDrink[], withDays = false): string {
  const lines: string[] = [];
  let day: string | null = null;
  for (const d of drinks) {
    if (withDays) {
      const date = shortDate(d.createdAt);
      if (date !== day) {
        day = date;
        lines.push(`<b>${date}</b>`);
      }
    }
    lines.push(`${hhmm(d.createdAt)} ${escapeHtml(d.description)}`);
  }
  return lines.join("\n");
}
