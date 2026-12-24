// The year review (routes/year on the website): one account's year in drinks, as YearReview. Pure
// and browser-safe like the rest of src/lib, so a local account's browser computes exactly what
// the server would (web/src/lib/local/core.ts). Nothing here is stored: it is worked out when asked.
//
// Calendar dates, months and hours are TIME_ZONE's (Helsinki). A night is a run of drinks with no
// pause of 6 h (SESSION_GAP_MS in services/drinks.ts); its weekday is the evening's, so a drink at
// 01:00 on Saturday belongs to Friday night (noon to noon, as /yhteenveto's nights, recap.ts).
//
// Deliberately absent: money (people may not want to see what they spent) and estimates (‰): the
// review is about what was drunk, not about how drunk anyone was.

import type { DrinkKind, YearReview } from "../../shared/api.ts";
import { CATALOG, KALJA033, KALJA05, findPreset, presetName } from "./catalog.ts";
import { TIME_ZONE } from "./format.ts";
import { DAY_MS, ETHANOL_GRAMS_PER_LITRE, HOUR_MS, STANDARD_DRINK_GRAMS } from "./units.ts";

/** What the review needs of a drink. */
export interface ReviewDrink {
  alcoholMg: number;
  description: string;
  createdAt: number;
  productId: string | null;
  kcal: number | null;
}

const NIGHT_GAP_MS = 6 * HOUR_MS;
/** A night's weekday is that of the evening it began: noon to noon. */
const NIGHT_OFFSET_MS = 12 * HOUR_MS;
export const TOP_SHOWN = 5;
const NAME_MAX = 40;
/** From this hour until noon a drink isn't a night's latest. */
const LATEST_ENDS = 8;

export interface LocalTime {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
}

let wallClock: Intl.DateTimeFormat | null = null;

/** The wall-clock date and time in TIME_ZONE. */
export function local(ms: number): LocalTime {
  wallClock ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const o: Record<string, string> = {};
  for (const p of wallClock.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: Number(o.hour), min: Number(o.minute) };
}

/** The calendar year of a moment in TIME_ZONE. */
export const yearOf = (ms: number): number => local(ms).y;

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDate = (t: LocalTime) => `${t.y}-${pad(t.m)}-${pad(t.d)}`;
export const time = (t: LocalTime) => `${pad(t.h)}:${pad(t.min)}`;
/** Days since 1 January of the date's year (0 for 1 January). */
export const dayOfYear = (t: LocalTime) => Math.round((Date.UTC(t.y, t.m - 1, t.d) - Date.UTC(t.y, 0, 1)) / DAY_MS);
export const daysIn = (year: number) => Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS);
export const dateOfDay = (year: number, day: number) => new Date(Date.UTC(year, 0, 1 + day)).toISOString().slice(0, 10);
/** Monday 0 … Sunday 6. */
export const weekday = (t: LocalTime) => (new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay() + 6) % 7;

/**
 * How late in its night: minutes from noon, so 01:00 is later than 23:00. A drink in the morning
 * (from LATEST_ENDS on) is the next day's, not a night's latest (isLateDrink).
 */
export const minutesFromNoon = (t: LocalTime) => (t.h * 60 + t.min - 12 * 60 + 24 * 60) % (24 * 60);
export const isLateDrink = (t: LocalTime) => t.h < LATEST_ENDS || t.h >= 12;

/** Every preset's name in any language, and the old bot's shortcuts, to the name in `locale`. */
function presetNames(locale: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const preset of CATALOG.flatMap((c) => c.presets)) {
    const shown = presetName(preset, locale);
    names.set(preset.name, shown);
    if (preset.nameEn) names.set(preset.nameEn, shown);
    if (preset.nameSv) names.set(preset.nameSv, shown);
  }
  names.set(KALJA033.name, presetName(findPreset("b33a")!, locale));
  names.set(KALJA05.name, presetName(findPreset("b50")!, locale));
  return names;
}

/**
 * What counts as one drink in the review: a preset in the account's language whichever it was
 * logged in, and a product without its size, so its 33 cl and 50 cl servings count together.
 */
function nameOf(description: string, presets: ReadonlyMap<string, string>): string {
  const trimmed = description.trim();
  const preset = presets.get(trimmed);
  if (preset) return preset;
  const name = trimmed.replace(/\s*\(\d+(?:[.,]\d+)?\s*cl\)$/, "").trim() || trimmed;
  return [...name].length > NAME_MAX ? [...name].slice(0, NAME_MAX - 1).join("") + "…" : name;
}

/** `nameOf` for many drinks: each description's name is worked out once. */
export function drinkNamer(locale: string): (description: string) => string {
  const presets = presetNames(locale);
  const known = new Map<string, string>();
  return (description) => {
    let name = known.get(description);
    if (name === undefined) known.set(description, (name = nameOf(description, presets)));
    return name;
  };
}

/**
 * A drink's kind from what is stored of it: the emoji a catalogue drink or preset starts with
 * (servings.ts `emojiFor`, catalog.ts `EMOJI`), the preset and product words that tell long drinks
 * and ciders from beers (Alko files all three as brewery products, 🍺), and for a custom drink
 * ("Oma juoma - 4cl 40%", either language) its strength. The server knows catalogue drinks' own
 * kind better and passes it to yearReview; this is everyone's fallback, and a local account's only.
 */
export function kindOf(description: string): DrinkKind {
  const d = description.trim().toLowerCase();
  if (/lonkero|long ?drink|gin ?long|juomasekoitus/.test(d)) return "longdrink";
  if (/siideri|cider|cidre/.test(d)) return "cider";
  if (d.startsWith("🍺") || d.startsWith("/kalja") || /\b(olut|oluet|kalja|lager|ipa|stout|beer)\b/.test(d)) return "beer";
  if (d.startsWith("🥂") || /kuohu|samppanja|champagne|prosecco|cava\b|sparkling/.test(d)) return "sparkling";
  if (d.startsWith("🍷") || /\b(viini|wine)\b/.test(d)) return "wine";
  if (d.startsWith("🥃")) return "spirits";
  const percent = /(\d+(?:[.,]\d+)?)\s*%/.exec(d);
  if (percent && !d.startsWith("🍹")) {
    const abv = Number(percent[1]!.replace(",", "."));
    if (abv >= 20) return "spirits";
  }
  return "other";
}

/** A catalogue product's kind from Alko's type and subtype (servings.ts CatalogProduct). */
export function kindOfProduct(p: { type: string; subtype: string | null }): DrinkKind {
  const sub = (p.subtype ?? "").toLowerCase();
  if (p.type === "Panimotuotteet") return sub.startsWith("juomasekoitukset") ? "longdrink" : sub.startsWith("siiderit") ? "cider" : "beer";
  if (p.type === "Viinit") return sub.startsWith("kuohuviinit") ? "sparkling" : "wine";
  if (p.type === "Välituotteet") return "wine";
  if (p.type === "Väkevät") return "spirits";
  return "other";
}

/** Nights: runs of drinks with no pause of NIGHT_GAP_MS (drinks in ascending order). */
function nights<D extends ReviewDrink>(drinks: readonly D[]): D[][] {
  const out: D[][] = [];
  let last = -Infinity;
  for (const d of drinks) {
    if (d.createdAt - last >= NIGHT_GAP_MS || out.length === 0) out.push([]);
    out.at(-1)!.push(d);
    last = d.createdAt;
  }
  return out;
}

const grams = (drinks: readonly ReviewDrink[]) => drinks.reduce((s, d) => s + d.alcoholMg, 0) / 1000;

/**
 * The review of `year` from the account's drinks (any order; those of other years are ignored,
 * except the year before for the comparison). `years` lists the years with drinks (yearsWithDrinks).
 */
export function yearReview(
  all: readonly ReviewDrink[],
  year: number,
  now: number,
  locale: string,
  years: readonly number[],
  /** A better kind than the description tells, where known (the server's catalogue); null: kindOf. */
  kindKnown: (d: ReviewDrink) => DrinkKind | null = () => null,
): YearReview {
  const sorted = [...all].sort((a, b) => a.createdAt - b.createdAt);
  const at = new Map(sorted.map((d) => [d, local(d.createdAt)]));
  const drinks = sorted.filter((d) => at.get(d)!.y === year);
  const presets = presetNames(locale);

  const today = local(now);
  const ongoing = year === today.y;
  const days = ongoing ? dayOfYear(today) + 1 : daysIn(year);
  // The year before; while this one goes on, only up to the same date.
  const before = sorted.filter((d) => {
    const t = at.get(d)!;
    return t.y === year - 1 && (!ongoing || t.m < today.m || (t.m === today.m && t.d <= today.d));
  });

  const months = Array<number>(12).fill(0);
  const perDay = Array<number>(daysIn(year)).fill(0);
  const drinkingDays = new Set<number>();
  let kcal = 0;
  let kcalUnknown = 0;
  const counts = new Map<string, { count: number; productId: string | null }>();
  const kinds = new Map<DrinkKind, number>();
  let latest: { minutes: number; d: ReviewDrink } | null = null;
  for (const d of drinks) {
    const t = at.get(d)!;
    months[t.m - 1]! += d.alcoholMg / 1000 / STANDARD_DRINK_GRAMS;
    perDay[dayOfYear(t)]! += d.alcoholMg / 1000 / STANDARD_DRINK_GRAMS;
    drinkingDays.add(dayOfYear(t));
    if (d.kcal === null) kcalUnknown += 1;
    else kcal += d.kcal;
    const name = nameOf(d.description, presets);
    const entry = counts.get(name) ?? { count: 0, productId: null };
    entry.count += 1;
    if (d.productId) entry.productId = d.productId; // the latest one's, for its photo
    counts.set(name, entry);
    const kind = kindKnown(d) ?? kindOf(d.description);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const minutes = minutesFromNoon(t);
    if (isLateDrink(t) && (!latest || minutes > latest.minutes)) latest = { minutes, d };
  }

  const yearNights = nights(drinks);
  const weekdays = Array<number>(7).fill(0);
  const starts = Array<number>(24).fill(0);
  let biggest: ReviewDrink[] | null = null;
  for (const night of yearNights) {
    const first = night[0]!;
    weekdays[weekday(local(first.createdAt - NIGHT_OFFSET_MS))]! += 1;
    starts[at.get(first)!.h]! += 1;
    if (!biggest || grams(night) > grams(biggest)) biggest = night;
  }
  const usualStart = yearNights.length ? starts.indexOf(Math.max(...starts)) : null;

  const sortedDays = [...drinkingDays].sort((a, b) => a - b);
  let longestBreak: YearReview["longestBreak"] = null;
  for (let i = 1; i < sortedDays.length; i++) {
    const gap = sortedDays[i]! - sortedDays[i - 1]! - 1;
    if (gap > 0 && (!longestBreak || gap > longestBreak.days)) {
      longestBreak = { days: gap, from: dateOfDay(year, sortedDays[i - 1]! + 1), to: dateOfDay(year, sortedDays[i]! - 1) };
    }
  }

  const top = [...counts]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], locale))
    .slice(0, TOP_SHOWN)
    .map(([name, e]) => ({ name, count: e.count, productId: e.productId }));

  const moment = (d: ReviewDrink | undefined) => {
    if (!d) return null;
    const t = at.get(d)!;
    return { date: isoDate(t), time: time(t), name: nameOf(d.description, presets) };
  };

  const yearGrams = grams(drinks);
  return {
    year,
    years: [...years].sort((a, b) => b - a),
    drinks: drinks.length,
    standardDrinks: yearGrams / STANDARD_DRINK_GRAMS,
    alcoholLitres: yearGrams / ETHANOL_GRAMS_PER_LITRE,
    kcal,
    kcalUnknown,
    nights: yearNights.length,
    drinkingDays: drinkingDays.size,
    days,
    longestBreak,
    months,
    perDay: perDay.map((n) => Math.round(n * 10) / 10),
    weekdays,
    usualStart,
    biggestNight: biggest
      ? { date: isoDate(local(biggest[0]!.createdAt - NIGHT_OFFSET_MS)), drinks: biggest.length, standardDrinks: grams(biggest) / STANDARD_DRINK_GRAMS }
      : null,
    latest: moment(latest?.d),
    first: moment(drinks[0]),
    kinds: [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count })),
    top,
    distinct: counts.size,
    previous: before.length ? { standardDrinks: grams(before) / STANDARD_DRINK_GRAMS, nights: nights(before).length, toDate: ongoing } : null,
  };
}

/** The years with drinks, newest first, from the drinks' times (any order). */
export function yearsWithDrinks(times: Iterable<number>): number[] {
  const years = new Set<number>();
  for (const t of times) years.add(yearOf(t));
  return [...years].sort((a, b) => b - a);
}

/** The earliest and latest moment that can fall in `year` in any time zone (for a query that yearReview then narrows). */
export const yearBounds = (year: number) => ({ from: Date.UTC(year, 0, 1) - 14 * HOUR_MS, to: Date.UTC(year + 1, 0, 1) + 14 * HOUR_MS });
