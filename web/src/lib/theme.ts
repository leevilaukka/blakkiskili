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

/** Sets the page's colours from the choice (or the platform's, or the system's). */
export function applyTheme() {
  if (typeof document === "undefined") return;
  const choice = themeChoice();
  const theme = choice === "auto" ? platform : choice;
  const root = document.documentElement;
  if (theme) root.setAttribute("data-theme", theme);
  else root.removeAttribute("data-theme");
  // The browser bar matches the header: app.html has one colour per system setting, so a fixed
  // theme gives both its own surface colour, and "auto" puts back the system-matched pair.
  const surface = theme ? getComputedStyle(root).getPropertyValue("--color-surface-1").trim() : "";
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.dataset.system ??= meta.content;
    meta.content = barColor(surface || meta.dataset.system);
  }
  for (const listener of listeners) listener();
}

// An open sheet's backdrop (#lib/components/Sheet.svelte, rgb(0 0 0 / 55%)) dims the page; the browser's bars
// (theme-color: Android's status bar, Safari's) and the Mini App's Telegram header dim with it, as a
// native app's do.
const DIM = 0.55;
let dimmed = 0;

/** A sheet opened (true) or closed (false); the bars stay dimmed while any is open. */
export function dimBars(on: boolean) {
  dimmed = Math.max(0, dimmed + (on ? 1 : -1));
  applyTheme();
}

/** The page's surface colour (#rrggbb) as the bars should show it now: darker under a sheet's backdrop. */
export function barColor(surface: string): string {
  if (!dimmed || !/^#[0-9a-f]{6}$/i.test(surface)) return surface;
  const channel = (i: number) =>
    Math.round(parseInt(surface.slice(i, i + 2), 16) * (1 - DIM))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}
