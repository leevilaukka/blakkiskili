// The site's colours: the system's by default, or light, dark or superdark as chosen in Asetukset, and
// the accent colour (accents.ts), kept in this browser only (localStorage, never sent anywhere). app.css
// draws the theme from data-theme on <html>; without it the system's setting decides. Superdark is the
// dark theme (data-theme="dark") with data-superdark: only the site's own look (data-site) turns black,
// and only there does data-accent change anything. The event screen and the TV of a cast have an
// accent of their own (setScreenAccent); Discord has none.
//
// app.html applies the choice with a small inline script before the first paint (so a dark choice
// doesn't flash white while the app loads); keep its key and values in step with these. In the
// Telegram Mini App "auto" follows Telegram's theme rather than the system's (setPlatformTheme).
// Pages that fix their own colours (the event screen, the Cast receiver) set data-theme
// themselves and call applyTheme() when they let go of it.

import { type Accent, accentOf, DEFAULT_ACCENT, HIDDEN_ACCENT } from "./accents.ts";
import { isNewYear, NIGHT, newYearWanted } from "./newyearlook.ts";

export type ThemeChoice = "auto" | "light" | "dark" | "superdark";

const KEY = "kili-theme";
const ACCENT_KEY = "kili-accent";
const FOUND_KEY = "kili-accent-found";
/** Telegram's light or dark in the Mini App: what "auto" means there. */
let platform: "light" | "dark" | null = null;
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark" || saved === "superdark") return saved;
  } catch {}
  return "auto";
}

export function chooseTheme(choice: ThemeChoice) {
  try {
    if (choice === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {}
  applyTheme();
}

export function accentChoice(): Accent {
  try {
    return accentOf(localStorage.getItem(ACCENT_KEY)).id;
  } catch {}
  return DEFAULT_ACCENT;
}

export function chooseAccent(accent: Accent) {
  try {
    if (accent === DEFAULT_ACCENT) localStorage.removeItem(ACCENT_KEY);
    else localStorage.setItem(ACCENT_KEY, accent);
  } catch {}
  applyTheme();
}

/** Whether this browser has found the hidden colour (accents.ts, HIDDEN_ACCENT). */
export function hiddenFound(): boolean {
  try {
    return localStorage.getItem(FOUND_KEY) !== null || accentChoice() === HIDDEN_ACCENT.id;
  } catch {}
  return false;
}

export function findHidden() {
  try {
    localStorage.setItem(FOUND_KEY, "1");
  } catch {}
}

/** The Mini App's own theme, used while the choice is "auto". */
export function setPlatformTheme(theme: "light" | "dark") {
  platform = theme;
  applyTheme();
}

/** Called when the colours change (the Mini App repaints Telegram's header to match). */
export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// What the browser's bars show, light and dark: the header's colour (--color-header) under a header
// and on the sign-in page, the page's own colour (--color-page) on pages without a red top (signing up), and the plain surface on the
// Discord Activity, the Cast receiver and a transparent event screen. In step with app.css and app.html's theme-color.
// On the site itself the accent gives the header's colour (accents.ts) and superdark makes both black.
const BARS = {
  red: { light: "#52000a", dark: "#52000a" },
  page: { light: "#eceef1", dark: "#0d0d0f" },
  plain: { light: "#ffffff", dark: "#18181b" },
} as const;
export type Bar = keyof typeof BARS;
// app.html draws the sign-in page's red top before this runs, and has made the bars red with it.
let bar: Bar = typeof document !== "undefined" && document.documentElement.dataset.intro ? "red" : "page";

const SUPERDARK_BAR = "#000000";
/** The bars follow the accent and superdark only where the page does: under data-site. */
let ownLook = true;

/** Which bar the page has, and whether it has the site's own look (the layout tells); repaints when either changes. */
export function setBar(next: Bar, site: boolean) {
  if (next === bar && site === ownLook) return;
  bar = next;
  ownLook = site;
  applyTheme();
}

/** The header's red where there is one, else nothing: the Mini App's own header follows it. */
export const barIsRed = () => bar === "red";

/** Sets the page's colours from the choice (or the platform's, or the system's). */
export function applyTheme() {
  if (typeof document === "undefined") return;
  const choice = themeChoice();
  const superdark = choice === "superdark";
  const theme = choice === "auto" ? platform : superdark ? "dark" : choice;
  const accent = accentOf(accentChoice());
  const root = document.documentElement;
  root.toggleAttribute("data-superdark", superdark);
  root.toggleAttribute("data-newyear", isNewYear(Date.now()) && newYearWanted());
  if (accent.id === DEFAULT_ACCENT) root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", accent.id);
  if (theme) root.setAttribute("data-theme", theme);
  else root.removeAttribute("data-theme");
  paintBars();
  for (const listener of listeners) listener();
}

/** The browser's bars in the page's colours, in the theme on <html> now. */
export function paintBars() {
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme") as "light" | "dark" | null;
  const superdark = root.hasAttribute("data-superdark");
  const accent = accentOf(ownLook ? accentChoice() : screenAccent);
  const night = ownLook && root.hasAttribute("data-newyear");
  // app.html has one theme-color per system setting: a fixed theme gives both its own colour.
  // (getAttribute: the Chromecast's Chrome 92 has no meta.media, and an error here leaves a blank page.)
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const shade = theme ?? (meta.getAttribute("media")?.includes("dark") ? "dark" : "light");
    meta.content = barColor(ownLook && superdark && bar !== "plain" ? SUPERDARK_BAR : bar === "red" ? (night ? NIGHT : accent.top[shade]) : BARS[bar][shade]);
  }
}

/** The accent of the event screen (routes/screen) or the TV (routes/cast), or null as it is left: not the person's own, as others look at it. */
let screenAccent: Accent | null = null;
export function setScreenAccent(accent: Accent | null) {
  screenAccent = accent;
  const root = document.documentElement;
  if (!accent || accent === DEFAULT_ACCENT) root.removeAttribute("data-screen-accent");
  else root.setAttribute("data-screen-accent", accent);
  paintBars();
}

// An open sheet's backdrop (#lib/components/ui/Sheet.svelte, rgb(0 0 0 / 55%)) dims the page; the browser's bars
// (theme-color: Android's status bar, Safari's) and the Mini App's Telegram header dim with it, as a
// native app's do.
const DIM = 0.55;
let dimmed = 0;

/** A sheet opened (true) or closed (false); the bars stay dimmed while any is open. */
export function dimBars(on: boolean) {
  dimmed = Math.max(0, dimmed + (on ? 1 : -1));
  applyTheme();
}

/** A colour (#rrggbb) as the bars should show it now: darker under a sheet's backdrop. */
export function barColor(surface: string): string {
  if (!dimmed || !/^#[0-9a-f]{6}$/i.test(surface)) return surface;
  const channel = (i: number) =>
    Math.round(parseInt(surface.slice(i, i + 2), 16) * (1 - DIM))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}
