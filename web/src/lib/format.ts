import { intlLocale, T, type Locale } from "./i18n.svelte.ts";

const formats = new Map<string, Intl.NumberFormat>();
/** A number with exactly `digits` decimals in the site's language. */
const fixed = (digits: number) => {
  const key = `${intlLocale()}:${digits}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return f;
};

/** 0.4213 → "0,42" ("0.42" in English) */
export const permille = (v: number) => fixed(2).format(v);
/** 1.5 → "1,5" ("1.5" in English) */
export const decimal1 = (v: number) => fixed(1).format(v);

export const clock = (ms: number, locale?: Locale) => new Date(ms).toLocaleTimeString(intlLocale(locale), { hour: "2-digit", minute: "2-digit" });

/** "tänään 21:30", "huomenna 02:10" or "ma 21:30" (in English "today 21:30", "Mon 21:30"); a week or more ahead with the date, "ma 4.1. 21:30". */
export function dayClock(ms: number, now: number): string {
  const a = new Date(ms);
  const b = new Date(now);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(a) - midnight(b)) / 86_400_000);
  const day =
    days === 0
      ? T.common.today
      : days === 1
        ? T.common.tomorrow
        : days === -1
          ? T.common.yesterday
          : a.toLocaleDateString(intlLocale(), { weekday: "short", ...(days > 6 && { day: "numeric", month: "numeric" }) });
  return `${day} ${clock(ms)}`;
}

/** A moment's day and time apart, for a text that is read later too: { day: "su 27. joulukuuta", time: "12.00" }; in `locale`, or the language in force. */
export const dateClock = (ms: number, locale?: Locale) => ({
  day: new Date(ms).toLocaleDateString(intlLocale(locale), { weekday: "short", day: "numeric", month: "long" }),
  time: clock(ms, locale),
});

/** 1764000000000 → "24.11.2025" ("24/11/2025" in English) */
export const date = (ms: number) => new Date(ms).toLocaleDateString(intlLocale());

/** "2027-01-02" → "2.1.2027": a day without a time, the same in every time zone. */
export const isoDay = (day: string) => date(new Date(`${day}T12:00`).getTime());

/** 4.6 → "4,6" ("4.6" in English): a number as it is, at most two decimals. */
export const plainNumber = (v: number) => v.toLocaleString(intlLocale(), { maximumFractionDigits: 2, useGrouping: false });
