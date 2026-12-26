// How long until a group's event: in words on its page, and in the corner of its screens on the
// last day, second by second for the last ten minutes (as New Year's countdown, newyear.ts).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SECONDS_FROM = 10 * MINUTE;

/** For "Alkaa 3 tunnin päästä"; null once it has begun. Days are the calendar's: from Thursday evening to Saturday is two. */
export function untilEvent(from: number, now: number): { unit: "days" | "hours" | "minutes"; n: number } | null {
  const left = from - now;
  if (left <= 0) return null;
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(from) - midnight(now)) / (24 * HOUR));
  if (days >= 2 && left >= 24 * HOUR) return { unit: "days", n: days };
  return left >= 1.5 * HOUR ? { unit: "hours", n: Math.round(left / HOUR) } : { unit: "minutes", n: Math.ceil(left / MINUTE) };
}

/** For a screen: whole hours and minutes, or seconds when few are left; null once it has begun. */
export function screenCountdown(from: number, now: number): { h: number; m: number } | { seconds: number } | null {
  const left = from - now;
  if (left <= 0) return null;
  if (left <= SECONDS_FROM) return { seconds: Math.ceil(left / 1000) };
  const minutes = Math.ceil(left / MINUTE);
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** How long until screenCountdown answers something else. */
export function nextCount(from: number, now: number): number {
  const step = from - now <= SECONDS_FROM ? 1000 : MINUTE;
  return (from - now) % step || step;
}
