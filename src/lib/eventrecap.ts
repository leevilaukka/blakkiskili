// A web group's event in numbers once it is over (routes/groups/[id]/event on the website, and the
// closing picture of its screens), as EventRecap. Pure like groupyear.ts, whose rules it follows:
// nobody is named, there are no numbers with fewer than MIN_PEOPLE members who drank, and an hour
// or a drink fewer than SHARED_BY of them had isn't singled out. No money, ‰ or energy. Worked out
// when asked and never stored.

import type { EventRecap } from "../../shared/api.ts";
import { MIN_PEOPLE, SHARED_BY, type GroupYearDrink } from "./groupyear.ts";
import { DAY_MS, HOUR_MS, STANDARD_DRINK_GRAMS } from "./units.ts";
import { TOP_SHOWN, drinkNamer } from "./yearreview.ts";

export const EVENT_MIN_MS = HOUR_MS;
/** A week: a festival fits. */
export const EVENT_MAX_MS = 7 * DAY_MS;
export const EVENT_AHEAD_MS = 366 * DAY_MS;
/**
 * How far back an end or a start may be set. The members' chart shows a day back anyway; further
 * would let whoever sets it look into what the members drank on any earlier evening.
 */
export const EVENT_BACK_MS = DAY_MS;
/** How long the group's screens show the recap after the event, before going back to the chart. */
export const CLOSING_MS = 2 * HOUR_MS;
/** How long before the event the group's screens start to count down to it. */
export const COUNTDOWN_MS = DAY_MS;
/** At most this many bars, each a whole number of hours. */
const BARS = 24;

export interface EventTimes {
  from: number;
  to: number;
}

/** Whether the event may be set so now; an end or start that stays as it was may be further back. */
export function validEvent({ from, to }: EventTimes, now: number, was: EventTimes | null): boolean {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return false;
  if (to - from < EVENT_MIN_MS || to - from > EVENT_MAX_MS || to > now + EVENT_AHEAD_MS) return false;
  return (from >= now - EVENT_BACK_MS || from === was?.from) && (to >= now - EVENT_BACK_MS || to === was?.to);
}

/** The recap from the members' drinks in [from, to), any order; null with fewer than MIN_PEOPLE members who drank. */
export function eventRecap(drinks: readonly GroupYearDrink[], { from, to }: EventTimes, locale: string): EventRecap | null {
  const people = new Set(drinks.map((d) => d.userId)).size;
  if (people < MIN_PEOPLE) return null;
  const nameOf = drinkNamer(locale);
  const start = from - (from % HOUR_MS);
  const hours = Math.ceil((to - start) / HOUR_MS);
  const barHours = Math.ceil(hours / BARS);
  const bars = Array<number>(Math.ceil(hours / barHours)).fill(0);
  const perHour = new Map<number, { people: Set<string>; drinks: number }>();
  const names = new Map<string, { people: Set<string>; count: number }>();
  let mg = 0;
  for (const d of drinks) {
    mg += d.alcoholMg;
    const hour = Math.floor((d.createdAt - start) / HOUR_MS);
    bars[Math.floor(hour / barHours)]! += 1;
    let h = perHour.get(hour);
    if (!h) perHour.set(hour, (h = { people: new Set(), drinks: 0 }));
    h.people.add(d.userId);
    h.drinks += 1;
    const name = nameOf(d.description);
    let n = names.get(name);
    if (!n) names.set(name, (n = { people: new Set(), count: 0 }));
    n.people.add(d.userId);
    n.count += 1;
  }
  // the earliest of equals
  const [busiest] = [...perHour].filter(([, h]) => h.people.size >= SHARED_BY).sort((a, b) => b[1].drinks - a[1].drinks || a[0] - b[0]);
  return {
    from,
    to,
    people,
    drinks: drinks.length,
    standardDrinks: mg / 1000 / STANDARD_DRINK_GRAMS,
    start,
    barHours,
    bars,
    busiestHour: busiest ? { start: start + busiest[0] * HOUR_MS, drinks: busiest[1].drinks } : null,
    top: [...names]
      .filter(([, n]) => n.people.size >= SHARED_BY)
      .sort((a, b) => b[1].people.size - a[1].people.size || b[1].count - a[1].count || a[0].localeCompare(b[0], locale))
      .slice(0, TOP_SHOWN)
      .map(([name, n]) => ({ name, people: n.people.size })),
    distinct: names.size,
  };
}
