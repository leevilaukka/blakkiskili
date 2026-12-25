// A group's year review (routes/groups/[id]/year on the website): what its members' year looked
// like together, as GroupYear. Pure like yearreview.ts, whose name, kind and clock rules it shares;
// worked out when asked and never stored.
//
// A night is noon to noon in TIME_ZONE, as in /yhteenveto (recap.ts): in a big group somebody is
// nearly always drinking, so nights split at pauses, as one person's are, would never end. A drink
// belongs to its night's year, so the small hours of 1 January are still the old year's.
//
// Nobody is named, and what would tell of one person is left out: a year needs MIN_PEOPLE members
// with drinks, and a listed drink, the biggest night and the shared night at least SHARED_BY of
// them. Neither the latest drink's name nor money, ‰ or energy is told. "Shared" says only that
// members drank on the same night, never that they were together: that isn't known.

import type { DrinkKind, GroupYear } from "../../shared/api.ts";
import { DAY_MS, ETHANOL_GRAMS_PER_LITRE, HOUR_MS, STANDARD_DRINK_GRAMS } from "./units.ts";
import { TOP_SHOWN, dateOfDay, dayOfYear, daysIn, drinkNamer, isLateDrink, isoDate, kindOf, local, minutesFromNoon, time, weekday, type LocalTime } from "./yearreview.ts";

/** Fewer members with drinks than this, and the group has no review of the year. */
export const MIN_PEOPLE = 3;
/** A drink or a night fewer members than this had isn't singled out. */
export const SHARED_BY = 2;
/** Drinks listed of a night, at most. */
const NIGHT_DRINKS_SHOWN = 3;
/**
 * The drinks most of a night's drinkers had, for /yhteenveto and last night on the group's page: how many had each,
 * never how many were drunk. With counts, or a drink only one had, a small group could tell from
 * the list who drank what and how much. Empty with fewer than MIN_PEOPLE who drank.
 */
export function sharedDrinks(drinks: readonly { userId: string; description: string }[], nameOf: (description: string) => string, locale: string): { name: string; people: number }[] {
  if (new Set(drinks.map((d) => d.userId)).size < MIN_PEOPLE) return [];
  const names = new Map<string, Set<string>>();
  for (const d of drinks) {
    const name = nameOf(d.description);
    names.set(name, (names.get(name) ?? new Set<string>()).add(d.userId));
  }
  return [...names]
    .filter(([, people]) => people.size >= SHARED_BY)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0], locale)) // equals by name: by count would tell of the counts
    .slice(0, NIGHT_DRINKS_SHOWN)
    .map(([name, people]) => ({ name, people: people.size }));
}

/** The first year a group is asked about: imported drinks may carry any date. */
export const FIRST_YEAR = 2000;

export interface GroupYearDrink {
  userId: string;
  alcoholMg: number;
  description: string;
  createdAt: number;
  productId: string | null;
}

const NIGHT_OFFSET_MS = 12 * HOUR_MS;

/** Noon on 1 January in TIME_ZONE. */
function firstNoon(year: number): number {
  const guess = Date.UTC(year, 0, 1, 12);
  return guess - (local(guess).h - 12) * HOUR_MS;
}

/** The nights of `year`: from noon on 1 January to the next year's, `to` not included. */
export const groupYearBounds = (year: number) => ({ from: firstNoon(year), to: firstNoon(year + 1) });

/**
 * What `year` is compared with: the whole year before, or while `year` is still going, the year
 * before up to the night of the same date.
 */
export function previousBounds(year: number, now: number): { from: number; to: number; toDate: boolean } {
  const whole = groupYearBounds(year - 1);
  if (now >= groupYearBounds(year).to) return { ...whole, toDate: false };
  const t = local(now - NIGHT_OFFSET_MS);
  const nights = dayOfYear({ ...t, y: year - 1 }) + 1;
  return { from: whole.from, to: Math.min(whole.to, whole.from + nights * DAY_MS), toDate: true };
}

/**
 * The review of `year` from the members' drinks within groupYearBounds(year), any order; null with
 * fewer than MIN_PEOPLE members who drank.
 */
export function groupYear(
  drinks: readonly GroupYearDrink[],
  year: number,
  now: number,
  locale: string,
  /** The year before (previousBounds); not compared when too few drank then. */
  before: { standardDrinks: number; people: number; toDate: boolean } | null,
  kindKnown: (d: GroupYearDrink) => DrinkKind | null = () => null,
): GroupYear | null {
  const people = new Set(drinks.map((d) => d.userId)).size;
  if (people < MIN_PEOPLE) return null;

  // A big group has tens of thousands of drinks a year: each hour's wall clock is worked out once.
  const hours = new Map<number, LocalTime>();
  const at = (ms: number): LocalTime => {
    const hour = Math.floor(ms / HOUR_MS);
    let t = hours.get(hour);
    if (!t) hours.set(hour, (t = local(hour * HOUR_MS)));
    return { ...t, min: Math.floor((ms % HOUR_MS) / 60_000) };
  };
  const nameOf = drinkNamer(locale);

  const today = local(now - NIGHT_OFFSET_MS);
  const days = today.y === year ? dayOfYear(today) + 1 : daysIn(year);
  const months = Array<number>(12).fill(0);
  const nights = new Map<number, { people: Set<string>; mg: number; drinks: number }>();
  const names = new Map<string, { people: Set<string>; count: number; productId: string | null; at: number }>();
  const kinds = new Map<DrinkKind, number>();
  let latest: { minutes: number; t: LocalTime } | null = null;
  let mg = 0;
  for (const d of drinks) {
    mg += d.alcoholMg;
    const evening = at(d.createdAt - NIGHT_OFFSET_MS);
    months[evening.m - 1]! += d.alcoholMg / 1000 / STANDARD_DRINK_GRAMS;
    const day = dayOfYear(evening);
    let night = nights.get(day);
    if (!night) nights.set(day, (night = { people: new Set(), mg: 0, drinks: 0 }));
    night.people.add(d.userId);
    night.mg += d.alcoholMg;
    night.drinks += 1;

    const name = nameOf(d.description);
    let entry = names.get(name);
    if (!entry) names.set(name, (entry = { people: new Set(), count: 0, productId: null, at: -Infinity }));
    entry.people.add(d.userId);
    entry.count += 1;
    if (d.productId && d.createdAt > entry.at) Object.assign(entry, { productId: d.productId, at: d.createdAt }); // the latest one's, for its photo

    const kind = kindKnown(d) ?? kindOf(d.description);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const t = at(d.createdAt);
    const minutes = minutesFromNoon(t);
    if (isLateDrink(t) && (!latest || minutes > latest.minutes)) latest = { minutes, t };
  }

  const perNight = Array<number>(daysIn(year)).fill(0);
  const weekdays = Array<number>(7).fill(0);
  const dates = [...nights].sort((a, b) => a[0] - b[0]);
  let shared: GroupYear["sharedNight"] = null;
  let biggest: { day: number; mg: number; drinks: number } | null = null;
  for (const [day, night] of dates) {
    const n = night.people.size;
    perNight[day] = n;
    const date = new Date(Date.UTC(year, 0, 1 + day));
    weekdays[weekday({ y: year, m: date.getUTCMonth() + 1, d: date.getUTCDate(), h: 12, min: 0 })]! += n;
    if (n < SHARED_BY) continue;
    // of equals, the one with more drinks
    if (!shared || n > shared.people || (n === shared.people && night.drinks > shared.drinks)) shared = { date: dateOfDay(year, day), people: n, drinks: night.drinks };
    if (!biggest || night.mg > biggest.mg) biggest = { day, mg: night.mg, drinks: night.drinks };
  }

  return {
    year,
    people,
    drinks: drinks.length,
    standardDrinks: mg / 1000 / STANDARD_DRINK_GRAMS,
    alcoholLitres: mg / 1000 / ETHANOL_GRAMS_PER_LITRE,
    nights: nights.size,
    days,
    perNight,
    months,
    weekdays,
    sharedNight: shared,
    biggestNight: biggest ? { date: dateOfDay(year, biggest.day), drinks: biggest.drinks, standardDrinks: biggest.mg / 1000 / STANDARD_DRINK_GRAMS } : null,
    latest: latest ? { date: isoDate(latest.t), time: time(latest.t) } : null,
    kinds: [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count })),
    top: [...names]
      .filter(([, e]) => e.people.size >= SHARED_BY)
      .sort((a, b) => b[1].people.size - a[1].people.size || b[1].count - a[1].count || a[0].localeCompare(b[0], locale))
      .slice(0, TOP_SHOWN)
      .map(([name, e]) => ({ name, people: e.people.size, productId: e.productId })),
    distinct: names.size,
    previous: before && before.people >= MIN_PEOPLE ? before : null,
  };
}
