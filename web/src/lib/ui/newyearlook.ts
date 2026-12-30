// The site's look over New Year, December 31 and January 1 by the device's own clock: the page top is a
// night sky (data-newyear on <html>, set by theme.ts and before the first paint by app.html; colours in
// app.css) with fireworks (#lib/components/layout/NightSky.svelte), and a greeting is shown to whoever
// has the site open at midnight. On for everyone, with a switch in Asetukset while it lasts, kept in this
// browser. The event screens and casts have a New Year of their own (#lib/screen/newyear.ts).

/** The night sky's colour: app.css (--color-header) and app.html repeat it (test/newyearlook.test.ts). */
export const NIGHT = "#0b1030";
const KEY = "kili-newyear";
/** How long after midnight a phone just woken up is still greeted. */
const GREET_WITHIN_MS = 60_000;
/** Timers sleep with the device: look again at least this often. */
const MAX_WAIT_MS = 10 * 60_000;

export function isNewYear(ms: number): boolean {
  const d = new Date(ms);
  return (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() === 1);
}

/** The year being celebrated: on December 31 the next one. */
export const newYearOf = (ms: number) => new Date(ms).getFullYear() + (new Date(ms).getMonth() === 11 ? 1 : 0);

/** The year to greet now, for a page that has been open since `openedAt`: only one that saw the year change. */
export function yearToGreet(ms: number, openedAt: number): number | null {
  const year = new Date(ms).getFullYear();
  const midnight = new Date(year, 0, 1).getTime();
  return openedAt < midnight && ms - midnight < GREET_WITHIN_MS ? year : null;
}

/** How long until the look may change: the next midnight, or sooner. */
export function untilNextLook(ms: number): number {
  const d = new Date(ms);
  return Math.min(MAX_WAIT_MS, Math.max(1, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - ms));
}

export function newYearWanted(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {}
  return true;
}

/** Call applyTheme() after it. */
export function wantNewYear(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {}
}
