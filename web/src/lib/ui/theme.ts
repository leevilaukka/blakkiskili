// The site's colours: the system's by default, or light or dark as chosen in Asetukset, kept in
// this browser only (localStorage, never sent anywhere). app.css draws the theme from data-theme
// on <html>; without it the system's setting decides.
//
// app.html applies the choice with a small inline script before the first paint (so a dark choice
// doesn't flash white while the app loads); keep its key and values in step with these. In the
// Telegram Mini App "auto" follows Telegram's theme rather than the system's (setPlatformTheme).
// Pages that fix their own colours (the event screen, the Cast receiver) set data-theme
// themselves and call applyTheme() when they let go of it.

export type ThemeChoice = "auto" | "light" | "dark";

const KEY = "kili-theme";
/** Telegram's light or dark in the Mini App: what "auto" means there. */
let platform: "light" | "dark" | null = null;
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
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

// What the browser's bars show, light and dark: the header's red (--color-brand-4) under a header
// and on the sign-in page, the page's own colour (--color-page) on pages without a red top (signing up), and the plain surface on the
// Discord Activity, the Cast receiver and a transparent event screen. In step with app.css and app.html's theme-color.
const BARS = {
  red: { light: "#52000a", dark: "#52000a" },
  page: { light: "#eceef1", dark: "#0d0d0f" },
  plain: { light: "#ffffff", dark: "#18181b" },
} as const;
export type Bar = keyof typeof BARS;
// app.html draws the sign-in page's red top before this runs, and has made the bars red with it.
let bar: Bar = typeof document !== "undefined" && document.documentElement.dataset.intro ? "red" : "page";

/** Which bar the page has (the layout tells); repaints when it changes. */
export function setBar(next: Bar) {
  if (next === bar) return;
  bar = next;
  applyTheme();
}

/** The header's red where there is one, else nothing: the Mini App's own header follows it. */
export const barIsRed = () => bar === "red";

/** Sets the page's colours from the choice (or the platform's, or the system's). */
export function applyTheme() {
  if (typeof document === "undefined") return;
  const choice = themeChoice();
  const theme = choice === "auto" ? platform : choice;
  const root = document.documentElement;
  if (theme) root.setAttribute("data-theme", theme);
  else root.removeAttribute("data-theme");
  // app.html has one theme-color per system setting: a fixed theme gives both its own colour.
  // (getAttribute: the Chromecast's Chrome 92 has no meta.media, and an error here leaves a blank page.)
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = barColor(BARS[bar][theme ?? (meta.getAttribute("media")?.includes("dark") ? "dark" : "light")]);
  }
  for (const listener of listeners) listener();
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
