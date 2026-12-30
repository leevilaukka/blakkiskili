// The year review's pieces that aren't markup (routes/year): which cards a year gets, the drinker
// type, and the dates and numbers as shown. No runes or DOM, so bun's tests can import it.

import type { DrinkKind, GroupYear, YearReview } from "#shared/api.ts";
import type yearTexts from "../i18n/year.ts";

export type PersonaId = "rare" | "loyal" | "explorer" | "weekend" | "owl" | "early" | "steady";

export interface Persona {
  id: PersonaId;
  emoji: string;
  /** What the type's text fills in ({name}, {pct}, {n}, {time}). */
  values: Record<string, string | number>;
}

const EMOJI: Record<PersonaId, string> = { rare: "🦄", loyal: "💛", explorer: "🧭", weekend: "🎉", owl: "🦉", early: "🌅", steady: "🐢" };

/** Below this many nights the year is a "rare guest" one, and the rhythm cards say little. */
export const FEW_NIGHTS = 6;

/** The first type that fits, in this order; "steady" when none does. */
export function persona(r: YearReview): Persona {
  const make = (id: PersonaId, values: Persona["values"] = {}): Persona => ({ id, emoji: EMOJI[id], values });
  if (r.nights < FEW_NIGHTS) return make("rare");
  const top = r.top[0];
  if (top && r.drinks >= 20 && top.count / r.drinks >= 0.5) return make("loyal", { name: top.name, pct: Math.round((top.count / r.drinks) * 100) });
  if (r.distinct >= 30) return make("explorer", { n: r.distinct });
  const weekend = (r.weekdays[4]! + r.weekdays[5]!) / Math.max(1, r.nights);
  if (weekend >= 0.7) return make("weekend", { pct: Math.round(weekend * 100) });
  if (r.latest && minutesAfterNoon(r.latest.time) >= 15 * 60) return make("owl", { time: r.latest.time }); // 03:00 or later
  if (r.usualStart !== null && r.usualStart >= 12 && r.usualStart < 18) return make("early");
  return make("steady");
}

/** "02:40" → minutes from noon (so after midnight is later than the evening). */
function minutesAfterNoon(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h! * 60 + m! - 12 * 60 + 24 * 60) % (24 * 60);
}

export type SlideId = "intro" | "empty" | "drinks" | "nights" | "sober" | "months" | "week" | "kinds" | "top" | "big" | "late" | "energy" | "compare" | "persona" | "summary";

/** The cards of a year, in order: only those it has something to say on. */
export function slidesOf(r: YearReview): SlideId[] {
  if (r.drinks === 0) return ["empty"];
  const few = r.nights < FEW_NIGHTS;
  const ids: (SlideId | false)[] = [
    "intro",
    "drinks",
    "nights",
    r.days - r.drinkingDays > 0 && "sober",
    !few && "months",
    !few && "week",
    r.kinds.length > 0 && "kinds",
    r.top.length > 0 && "top",
    !few && r.biggestNight !== null && r.biggestNight.drinks > 1 && "big",
    r.latest !== null && "late",
    r.kcal > 0 && "energy",
    r.previous !== null && "compare",
    "persona",
    "summary",
  ];
  return ids.filter((s): s is SlideId => s !== false);
}

/** The pie's colours, distinct hues that read on the card's dark background (the legend names them too). */
export const KIND_COLORS: Record<DrinkKind, string> = {
  beer: "#fbbf24",
  cider: "#a3e635",
  longdrink: "#38bdf8",
  wine: "#f43f5e",
  sparkling: "#f9a8d4",
  spirits: "#a78bfa",
  other: "#d4d4d8",
};
export const KIND_EMOJI: Record<DrinkKind, string> = { beer: "🍺", cider: "🍏", longdrink: "🍹", wine: "🍷", sparkling: "🥂", spirits: "🥃", other: "🥤" };

export interface PieSlice {
  kind: DrinkKind;
  count: number;
  share: number;
  /** Where on the ring it begins and how long it is, in the ring's own length units. */
  start: number;
  length: number;
}

/** The ring's slices for a circle of circumference `ring`, with a small gap between them. */
export function pie(kinds: YearReview["kinds"], ring: number, gap = 3): PieSlice[] {
  const total = kinds.reduce((s, k) => s + k.count, 0);
  let at = 0;
  return kinds.map((k) => {
    const share = total ? k.count / total : 0;
    const whole = share * ring;
    const slice = { kind: k.kind, count: k.count, share, start: at, length: kinds.length > 1 ? Math.max(0.5, whole - gap) : whole };
    at += whole;
    return slice;
  });
}

/**
 * A night's holiday, from its date ("YYYY-MM-DD", the evening's): the Finnish ones people go out
 * on, Easter's weekend by its date that year, and the pre-Christmas party season's Fridays and
 * Saturdays last, so a named day wins.
 */
export type Holiday = "vappu" | "juhannus" | "newyear" | "christmas" | "independence" | "halloween" | "valentine" | "easter" | "stpatrick" | "pikkujoulut";

export function holidayOf(iso: string): Holiday | null {
  const date = dayDate(iso);
  const y = date.getUTCFullYear();
  const md = iso.slice(5);
  const weekday = date.getUTCDay(); // 0 Sunday
  if (md >= "04-29" && md <= "05-01") return "vappu";
  // Midsummer Eve is the Friday from 19 to 25 June; its night and the Saturday's.
  const eve = [19, 20, 21, 22, 23, 24, 25].find((d) => new Date(Date.UTC(y, 5, d)).getUTCDay() === 5)!;
  if (md === `06-${eve}` || md === `06-${eve + 1}`) return "juhannus";
  if (md === "12-31") return "newyear";
  if (md === "12-24" || md === "12-25") return "christmas";
  if (md === "12-05" || md === "12-06") return "independence";
  if (md === "10-31") return "halloween";
  if (md === "02-14") return "valentine";
  if (md === "03-17") return "stpatrick";
  const easter = easterSunday(y);
  const fromEaster = Math.round((date.getTime() - easter.getTime()) / 86_400_000);
  if (fromEaster >= -2 && fromEaster <= 0) return "easter"; // Good Friday to Easter Sunday's night
  if (md >= "11-15" && md <= "12-20" && (weekday === 5 || weekday === 6)) return "pikkujoulut";
  return null;
}

/** Easter Sunday at noon UTC (the Gregorian computus, Meeus/Jones/Butcher). */
export function easterSunday(y: number): Date {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day, 12));
}

/** A quip's key in `T.year.quips`. */
export type QuipId = keyof typeof yearTexts.fi.quips;

/** The card's quip, if its numbers call for one (the texts are `T.year.quips`; an empty one is left out). */
export function quipOf(slide: SlideId, r: YearReview): QuipId | null {
  const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  switch (slide) {
    case "big": {
      if (!r.biggestNight) return null;
      const holiday = holidayOf(r.biggestNight.date);
      if (holiday) return holiday;
      const weekday = dayDate(r.biggestNight.date).getUTCDay();
      return weekday >= 1 && weekday <= 4 ? "weeknight" : null;
    }
    case "late": {
      if (!r.latest) return null;
      const m = minutes(r.latest.time);
      if (m >= 4 * 60 && m < 8 * 60) return "dawn";
      if (m >= 2 * 60 && m < 4 * 60) return "small_hours";
      if (m >= 12 * 60) return "before_midnight";
      return null;
    }
    case "week": {
      const top = r.weekdays.indexOf(Math.max(...r.weekdays));
      return top === 4 ? "friday" : top === 5 ? "saturday" : top === 6 ? "sunday" : "weekday";
    }
    case "months":
      return `month_${r.months.indexOf(Math.max(...r.months))}` as QuipId;
    case "sober": {
      const b = r.longestBreak;
      // A break begins after a drink, so the earliest is from 2 January (New Year's small hours).
      if (b && b.from <= `${r.year}-01-02` && b.to >= `${r.year}-01-31`) return "dry_january";
      if (b && b.days >= 60) return "two_months_off";
      if (b && b.days >= 30) return "month_off";
      return (r.days - r.drinkingDays) / r.days >= 0.85 ? "mostly_sober" : null;
    }
    case "nights": {
      const share = r.drinkingDays / r.days;
      return share >= 0.5 ? "busy_calendar" : share <= 0.1 ? "rarely" : null;
    }
    case "kinds": {
      const top = r.kinds[0]?.kind;
      return top && top !== "other" ? (`kind_${top}` as QuipId) : null;
    }
    case "top": {
      const first = r.top[0];
      return first && first.count >= Math.round(r.days / 7) && r.days >= 70 ? "weekly_loyal" : null;
    }
    case "compare": {
      const pct = r.previous ? change(r.standardDrinks, r.previous.standardDrinks) : null;
      return pct === null ? null : pct <= -10 ? "less" : pct >= 10 ? "more" : null;
    }
    default:
      return null;
  }
}

// ---------- A group's year (routes/groups/[id]/year) ----------

/**
 * A group's year in the shape of one person's, so the cards both have (and the sounds, which follow
 * the numbers) are the same code. What a group has no number for is empty, which leaves its card out.
 */
export function asReview(g: GroupYear, years: number[]): YearReview {
  return {
    year: g.year,
    years,
    drinks: g.drinks,
    standardDrinks: g.standardDrinks,
    alcoholLitres: g.alcoholLitres,
    kcal: 0,
    kcalUnknown: 0,
    nights: g.nights,
    drinkingDays: g.nights,
    days: g.days,
    longestBreak: null,
    months: g.months,
    perDay: g.perNight,
    weekdays: g.weekdays,
    usualStart: null,
    biggestNight: g.biggestNight,
    latest: g.latest && { ...g.latest, name: "" },
    first: null,
    kinds: g.kinds,
    top: g.top.map((t) => ({ name: t.name, count: t.people, productId: t.productId })),
    distinct: g.distinct,
    previous: g.previous && { standardDrinks: g.previous.standardDrinks, nights: 0, toDate: g.previous.toDate },
  };
}

/** The cards of a group's year: as one person's, less the days without drinks and the energy. */
export function groupSlidesOf(g: GroupYear): SlideId[] {
  return slidesOf(asReview(g, [])).filter((s) => s !== "sober" && s !== "energy" && (s !== "nights" || g.sharedNight !== null));
}

export type GroupTypeId = "rare" | "together" | "weekend" | "owl" | "explorer" | "steady";
export interface GroupType {
  id: GroupTypeId;
  emoji: string;
  values: Record<string, string | number>;
  /** The drinker type whose tune it gets (yearsound.ts). */
  tune: PersonaId;
}

/** The first type that fits, in this order; "steady" when none does. */
export function groupType(g: GroupYear): GroupType {
  if (g.nights < FEW_NIGHTS) return { id: "rare", emoji: "🦄", values: {}, tune: "rare" };
  // Everyone at once is a feat only from four people up.
  if (g.sharedNight && g.people >= 4 && g.sharedNight.people === g.people) return { id: "together", emoji: "🤝", values: {}, tune: "loyal" };
  const evenings = g.weekdays.reduce((s, n) => s + n, 0);
  const weekend = (g.weekdays[4]! + g.weekdays[5]!) / Math.max(1, evenings);
  if (weekend >= 0.65) return { id: "weekend", emoji: "🎉", values: { pct: Math.round(weekend * 100) }, tune: "weekend" };
  if (g.latest && minutesAfterNoon(g.latest.time) >= 16 * 60) return { id: "owl", emoji: "🦉", values: { time: g.latest.time }, tune: "owl" }; // 04:00 or later
  if (g.distinct >= 50) return { id: "explorer", emoji: "🧭", values: { n: g.distinct }, tune: "explorer" };
  return { id: "steady", emoji: "🐢", values: {}, tune: "steady" };
}

/** A group card's quip: the personal ones that fit several people too, and the shared night's holiday. */
export function groupQuipOf(slide: SlideId, g: GroupYear): QuipId | null {
  switch (slide) {
    case "nights":
      return g.sharedNight && holidayOf(g.sharedNight.date);
    case "big":
      // the same night as the shared one's: its quip was just read
      return g.biggestNight?.date === g.sharedNight?.date ? null : quipOf(slide, asReview(g, []));
    case "late":
      return "group_late";
    case "months":
    case "week":
    case "kinds":
    case "compare":
      return quipOf(slide, asReview(g, []));
    default:
      return null;
  }
}

/** Roughly one pizza's energy (a 350 g frozen pizza), for the energy card. */
export const PIZZA_KCAL = 900;

/**
 * Whether `year` has ended on `today` (the device's clock). Until then /year is a preview, found from
 * Asetukset: it isn't counted and doesn't stop the home page's card for the finished year.
 */
export const yearOver = (year: number, today: Date) => year < today.getFullYear();

/** How many days of January the home page offers the year that just ended. */
export const HOME_CARD_DAYS = 14;

/** The year the home page's card offers on `today` (January 1-14: the year before), whether or not it was seen. */
export function homeCardYear(today: Date): number | null {
  return today.getMonth() === 0 && today.getDate() <= HOME_CARD_DAYS ? today.getFullYear() - 1 : null;
}

// This browser remembers which years' reviews it has shown (any card, with drinks or not), so the
// home page stops offering one already seen. Nothing is sent: the counts are `track` on /year.
const seenKey = (year: number) => `kili-year-${year}-seen`;
export function markSeen(year: number) {
  try {
    localStorage.setItem(seenKey(year), "1");
  } catch {}
}
export function wasSeen(year: number): boolean {
  try {
    return localStorage.getItem(seenKey(year)) !== null;
  } catch {
    return false;
  }
}

/** "2026-02-06" as a Date at noon UTC, the same calendar day in any time zone the site is used in. */
export const dayDate = (iso: string) => new Date(`${iso}T12:00:00Z`);

/** The change from last year in whole percent; null when it rounds to nothing. */
export function change(now: number, before: number): number | null {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return Math.abs(pct) < 3 ? null : pct;
}
