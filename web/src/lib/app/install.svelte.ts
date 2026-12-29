// Installing the site as an app (PWA). Chromium browsers fire `beforeinstallprompt`: it is held
// here (the browser's own mini-infobar is skipped) and our popup's button opens the browser's
// dialog. Elsewhere the popup tells how: Safari on iPhone and iPad (Jaa → Lisää Koti-valikkoon),
// Firefox on Android (its menu) and Safari on a Mac (Arkisto → Lisää Dockiin).
//
// The popup (#lib/components/layout/InstallPrompt.svelte, opened by the layout on the home page) waits for some use:
// the site used on MIN_DAYS different days, or MIN_DRINKS drinks logged here over at least two.
// "Ei nyt" puts it off for longer each time and after MAX_LATER times for good; Asetukset still
// offers it. That use is kept in this browser's localStorage only.
//
// What the server is told (src/server/api/app.ts, the privacy text says so): that this session was
// opened in the installed app's window, and the popup's events as daily counts without who.

import type { AppInstallEvent, AppInstallMethod, AppInstallSource } from "#shared/api.ts";
import { api } from "../api.ts";
import { session } from "../session.svelte.ts";

/** Chromium's install event (not in TypeScript's DOM types). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export const MIN_DAYS = 3;
export const MIN_DRINKS = 4;
export const MAX_LATER = 3;
/** How long "Ei nyt" puts the popup off: the first time, the second. The third is for good. */
const LATER_DAYS = [14, 45];
/** "Selvä" after the steps: installed or not, it can't be seen, so not again for a while. */
const DONE_DAYS = 60;
const DAY_MS = 86_400_000;
const KEY = "kili-install";

export const install = $state<{
  /** The browser's held install event: our button can open its dialog (once). */
  prompt: BeforeInstallPromptEvent | null;
  /** Installed while this page was open. */
  installed: boolean;
  /** The popup is open, and where from. */
  open: Exclude<AppInstallSource, "browser"> | null;
}>({ prompt: null, installed: false, open: null });

interface Usage {
  /** Days the site was used on (YYYY-MM-DD, local time), the latest few. */
  days: string[];
  drinks: number;
  later: number;
  /** "Ei nyt" until then (epoch ms). */
  snoozedUntil: number;
}

function load(): Usage {
  try {
    const u = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Usage> | null;
    return {
      days: Array.isArray(u?.days) ? u.days.filter((d) => typeof d === "string").slice(-10) : [],
      drinks: typeof u?.drinks === "number" ? u.drinks : 0,
      later: typeof u?.later === "number" ? u.later : 0,
      snoozedUntil: typeof u?.snoozedUntil === "number" ? u.snoozedUntil : 0,
    };
  } catch {
    return { days: [], drinks: 0, later: 0, snoozedUntil: 0 };
  }
}

function save(u: Usage) {
  try {
    localStorage.setItem(KEY, JSON.stringify(u));
  } catch {}
}

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD in local time

/** Running in the installed app's own window (or the iPhone's home screen app). */
export function standalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"].some((m) => matchMedia(`(display-mode: ${m})`).matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isMacSafari = () => {
  const ua = navigator.userAgent;
  return /Macintosh/.test(ua) && /Version\//.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua);
};

/**
 * How this browser can install the site, or null: installed already, or a browser that can't (or
 * hasn't offered to, as Chromium doesn't once the app is installed). Reads `install`, so it can be
 * used in $derived.
 */
export function installMethod(): AppInstallMethod | null {
  if (typeof window === "undefined" || install.installed || standalone()) return null;
  if (install.prompt) return "prompt";
  const ua = navigator.userAgent;
  // Apps' own in-app browsers can't add to the home screen.
  if (/FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|Telegram/i.test(ua)) return null;
  if (isIos()) return "ios";
  if (/Android/.test(ua) && /Firefox\//.test(ua)) return "menu";
  if (isMacSafari() && /Version\/(1[7-9]|[2-9]\d)\./.test(ua)) return "mac";
  return null;
}

/**
 * On iPhone and iPad the home screen app has storage of its own: it starts signed out, and a local
 * account's data (in this browser's IndexedDB) isn't there.
 */
export const separateStorage = () => typeof window !== "undefined" && isIos();

/**
 * Whether this browser deletes a site's data after a week without a visit (WebKit's tracking
 * prevention: Safari, and every browser on iPhone and iPad). Not in the home screen app.
 */
export const evictsUnused = () => typeof window !== "undefined" && !standalone() && (isIos() || isMacSafari());

function report(event: AppInstallEvent, source: AppInstallSource, method: AppInstallMethod | null) {
  void api.appInstallEvent({ event, source, method: method ?? "unknown" }).catch(() => {});
}

let started = false;
let lastMethod: AppInstallMethod | null = null;
/** Where the install the browser is about to report came from (our button), else its own UI. */
let installingFrom: AppInstallSource = "browser";

// One install is counted once. Chromium may fire `appinstalled` more than once, and in every open
// tab of the site, so the tab whose button started it notes that here (shared by the tabs) and the
// first tab to hear of the install claims it.
const EVENT_KEY = "kili-install-event";
const CLAIM_MS = 10 * 60_000;

interface InstallNote {
  /** Our button opened the browser's dialog then, from there. */
  startedAt?: number;
  source?: AppInstallSource;
  /** An install was counted then. */
  countedAt?: number;
}

function readNote(): InstallNote {
  try {
    const n = JSON.parse(localStorage.getItem(EVENT_KEY) ?? "null") as InstallNote | null;
    return n && typeof n === "object" ? n : {};
  } catch {
    return {};
  }
}

function writeNote(n: InstallNote) {
  try {
    localStorage.setItem(EVENT_KEY, JSON.stringify(n));
  } catch {}
}

/** The install's source if it is this tab's to count, else null (counted already). */
function claimInstall(now = Date.now()): AppInstallSource | null {
  const n = readNote();
  if (n.countedAt && now - n.countedAt < CLAIM_MS) return null;
  const started = n.startedAt && now - n.startedAt < CLAIM_MS ? n.source : undefined;
  writeNote({ countedAt: now });
  return installingFrom !== "browser" ? installingFrom : (started ?? "browser");
}

/** Holds the browser's install event and notes installs. Call once, as early as possible. */
export function watchInstall() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // no mini-infobar: our popup offers it when the time is right
    install.prompt = e as BeforeInstallPromptEvent;
  });
  window.addEventListener("appinstalled", () => {
    if (!install.installed) {
      const source = claimInstall();
      if (source) report("installed", source, lastMethod ?? installMethod() ?? "prompt");
    }
    install.installed = true;
    install.prompt = null;
    install.open = null;
    installingFrom = "browser";
  });
  window.addEventListener("kili:drinks", (e) => {
    const detail = (e as CustomEvent<string>).detail;
    if (detail !== "tab" && detail !== "log") return; // "note" is Kumoa
    const u = load();
    u.drinks += 1;
    save(u);
  });
}

/** A signed-in visit today. In the installed app, also tells the server this session is the app's. */
export function noteUse() {
  if (standalone()) {
    if (!session.local) void api.appOpened().catch(() => {});
    return;
  }
  const u = load();
  const day = today();
  if (!u.days.includes(day)) {
    u.days = [...u.days, day].slice(-10);
    save(u);
  }
}

/** Whether the popup may open by itself now: enough use, not put off, and a way to install. */
export function popupDue(now = Date.now()): boolean {
  const method = installMethod();
  if (!method) return false;
  if (method === "ios" && session.local) return false; // the app wouldn't see this browser's data
  const u = load();
  if (u.later >= MAX_LATER || u.snoozedUntil > now) return false;
  return u.days.length >= MIN_DAYS || (u.drinks >= MIN_DRINKS && u.days.length >= 2);
}

export function openPopup(source: "popup" | "settings") {
  const method = installMethod();
  if (!method) return;
  lastMethod = method;
  install.open = source;
  report("shown", source, method);
}

/**
 * Closes the popup. `later` ("Ei nyt", Esc) puts it off for longer each time; `done` ("Selvä" after
 * the steps, which may or may not have been followed) for a while. Closing it in Asetukset puts
 * nothing off.
 */
export function closePopup(how: "later" | "done") {
  const source = install.open;
  install.open = null;
  if (!source) return;
  report(how, source, lastMethod);
  if (source !== "popup") return;
  const u = load();
  if (how === "later") u.later += 1;
  u.snoozedUntil = Date.now() + (how === "later" ? (LATER_DAYS[u.later - 1] ?? 0) : DONE_DAYS) * DAY_MS;
  save(u);
}

/** Opens the browser's own install dialog (Chromium). True when the person installed. */
export async function promptInstall(): Promise<boolean> {
  const e = install.prompt;
  const source = install.open ?? "settings";
  if (!e) return false;
  install.prompt = null; // it works once
  installingFrom = source;
  writeNote({ ...readNote(), startedAt: Date.now(), source });
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    report(outcome === "accepted" ? "accepted" : "declined", source, "prompt");
    if (outcome !== "accepted") installingFrom = "browser";
    return outcome === "accepted";
  } catch {
    installingFrom = "browser";
    return false;
  } finally {
    install.open = null;
  }
}
