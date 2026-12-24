// /yhteenveto: a group's night in numbers, for the morning after. Pure functions (the bot draws
// the chart with chart.ts and writes the text in commands.ts).
//
// A night runs from noon to noon in TIME_ZONE, so the small hours belong to the evening before and
// a drink the next afternoon starts a new night. Until 18:00 the recap is of the night that ended
// at noon; from 18:00 on, of the one that has begun (so far).

import { findPreset, FINNISH_PRESET_NAMES, KALJA033, KALJA05 } from "./catalog.ts";
import { hhmm, lastClockTime } from "./format.ts";
import { HOUR_MS, STANDARD_DRINK_GRAMS } from "./units.ts";

/** A night starts at this hour and ends at the same hour the next day. */
export const NIGHT_STARTS_AT = 12;
/** How long after a night has ended the recap is still of it (until 18:00). */
export const LAST_NIGHT_FOR_MS = 6 * HOUR_MS;
/** Drinks listed as the most popular, at most. */
export const POPULAR_SHOWN = 3;
/** A drink must have been had this many times to be listed as popular. */
export const POPULAR_MIN_COUNT = 2;
const POPULAR_NAME_MAX = 40;

/** The night as (from, to]: `to` is now while the night is still going. */
export interface NightWindow {
  from: number;
  to: number;
}

export function nightWindow(now: number): NightWindow {
  const noon = lastClockTime(now, NIGHT_STARTS_AT, 0);
  if (now - noon >= LAST_NIGHT_FOR_MS) return { from: noon, to: now };
  return { from: lastClockTime(noon - HOUR_MS, NIGHT_STARTS_AT, 0), to: noon };
}

/** The website's group page shows the night (so far) from this hour until 18:00: the morning after, not the evening itself. */
const MORNING_FROM = 5;
export function isMorningAfter(now: number): boolean {
  const h = Number(hhmm(now).slice(0, 2));
  return h >= MORNING_FROM && h < NIGHT_STARTS_AT + LAST_NIGHT_FOR_MS / HOUR_MS;
}

export interface RecapDrink {
  userId: string;
  description: string;
  alcoholMg: number;
  createdAt: number;
}

export interface NightSummary {
  drinks: number;
  standardDrinks: number;
  people: number;
  /** The hour with the most drinks (the earliest of equals): its start, and how many. */
  busiestHour: { start: number; drinks: number } | null;
  /** Most had first, only those had at least POPULAR_MIN_COUNT times. */
  popular: { name: string; count: number }[];
}

/**
 * The shortcut commands store their own name ("/kalja033") as the description: in the list they are
 * the menu's preset of the same beer, and count together with it. A preset logged by an English
 * account ("Cider 33cl 4.7%") counts as the Finnish one, since the recap is in Finnish.
 */
export const SHORTCUT_NAMES: ReadonlyMap<string, string> = new Map([
  [KALJA033.name, findPreset("b33a")!.name],
  [KALJA05.name, findPreset("b50")!.name],
  ...FINNISH_PRESET_NAMES,
]);

/**
 * What the most popular list counts as one drink: the description without its size, so a
 * product's 33 cl and 50 cl servings ("🍺 Karhu 4,6 (33 cl)", servingDescription) count together.
 */
export function drinkName(description: string): string {
  const shortcut = SHORTCUT_NAMES.get(description.trim());
  if (shortcut) return shortcut;
  const name = description.replace(/\s*\(\d+(?:[.,]\d+)?\s*cl\)$/, "").trim() || description.trim();
  return [...name].length > POPULAR_NAME_MAX ? [...name].slice(0, POPULAR_NAME_MAX - 1).join("") + "…" : name;
}

/** The numbers of a night's drinks (all of them in the window). `nameOf`: the website names them in the viewer's language. */
export function summarizeNight(drinks: readonly RecapDrink[], nameOf: (description: string) => string = drinkName): NightSummary {
  const hours = new Map<number, number>();
  const names = new Map<string, number>();
  for (const d of drinks) {
    // Hour buckets in UTC are the TIME_ZONE's hours too: its offsets are whole hours.
    const hour = d.createdAt - (d.createdAt % HOUR_MS);
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
    const name = nameOf(d.description);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  let busiestHour: NightSummary["busiestHour"] = null;
  for (const [start, n] of [...hours].sort((a, b) => a[0] - b[0])) {
    if (!busiestHour || n > busiestHour.drinks) busiestHour = { start, drinks: n };
  }
  const popular = [...names]
    .filter(([, n]) => n >= POPULAR_MIN_COUNT)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fi"))
    .slice(0, POPULAR_SHOWN)
    .map(([name, count]) => ({ name, count }));
  return {
    drinks: drinks.length,
    standardDrinks: drinks.reduce((s, d) => s + d.alcoholMg, 0) / 1000 / STANDARD_DRINK_GRAMS,
    people: new Set(drinks.map((d) => d.userId)).size,
    busiestHour,
    popular,
  };
}

/** "23–24" for the hour starting at `start` (wall clock, no wrap at midnight: "0–1"). */
export function hourSpan(start: number): string {
  const h = Number(hhmm(start).slice(0, 2));
  return `${h}–${h + 1}`;
}
