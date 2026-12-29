// The site as the bot's Telegram Mini App (RUNBOOK §12). Telegram opens /tg with its launch
// parameters in the fragment (#tgWebAppData=…&tgWebAppPlatform=…&tgWebAppThemeParams=…), and a
// t.me/<bot>?startapp=<param> link's parameter in the query (tgWebAppStartParam). The root layout
// takes them out of the address and posts the signed tgWebAppData to /api/auth/telegram/miniapp,
// which signs in, or holds a sign-up for someone without an account; routes/tg then goes to the
// page the parameter names (shared/startapp.ts), or to the sign-up.
//
// Telegram's telegram-web-app.js isn't loaded (the CSP allows only our own scripts): this is the
// part of its protocol the site uses. Events go to the client through TelegramWebviewProxy (the
// apps' webviews) and come back through window.Telegram.WebView.receiveEvent.
// https://core.telegram.org/api/web-events
//
// Only Telegram's apps (phones, desktop) run the site. Telegram Web frames /tg, where cookies
// don't reach us, so there the page only offers to open the site in a browser (routes/tg).

import { startPath } from "#shared/startapp.ts";
import { longHex } from "../ui/accents.ts";
import { barColor, barIsRed, onThemeChange, setPlatformTheme } from "../ui/theme.ts";

const TELEGRAM_WEB = "https://web.telegram.org";
const STORE = "kili-miniapp";

/** In a frame: Telegram Web (the only site allowed to frame /tg, see MINI_APP_PATH in static.ts). */
export const framed = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

interface ThemeParams {
  bg_color?: string;
}

export interface Launch {
  /** The signed launch data; null after a reload in the Mini App, when the session cookie carries on. */
  initData: string | null;
  theme: ThemeParams | null;
}

/**
 * Telegram's launch parameters, removed from the address so they don't linger in history. Null
 * outside Telegram. A reload inside the Mini App has no fragment any more; sessionStorage (the
 * webview's own) remembers that it is one.
 */
export function takeLaunch(): Launch | null {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.has("tgWebAppData") || params.has("tgWebAppVersion")) {
    const initData = params.get("tgWebAppData");
    const data = new URLSearchParams(initData ?? "");
    const param = new URLSearchParams(location.search).get("tgWebAppStartParam") ?? data.get("start_param");
    start = param ? startPath(param) : null;
    try {
      writeAllowed = JSON.parse(data.get("user") ?? "{}").allows_write_to_pm === true;
    } catch {}
    history.replaceState(history.state, "", location.pathname);
    version = params.get("tgWebAppVersion") ?? "";
    const launch = { initData, theme: parseTheme(params.get("tgWebAppThemeParams")) };
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ theme: launch.theme, version }));
    } catch {}
    return launch;
  }
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORE) ?? "null");
    if (kept && typeof kept === "object") {
      version = typeof kept.version === "string" ? kept.version : "";
      return { initData: null, theme: kept.theme ?? null };
    }
  } catch {}
  return null;
}

let version = "";

/** The Telegram client speaks Bot API `min` (e.g. "8.0") or newer. */
export function supports(min: string): boolean {
  const have = version.split(".").map(Number);
  const want = min.split(".").map(Number);
  for (let i = 0; i < want.length; i++) {
    const a = have[i] ?? 0;
    const b = want[i]!;
    if (!Number.isFinite(a)) return false;
    if (a !== b) return a > b;
  }
  return true;
}

/** Telegram's dialog for prepared messages (Bot API 8.0); only in the Mini App. */
export const canSendPrepared = () => active && supports("8.0");

/** Opens Telegram's dialog for sending a message the bot prepared (POST …/jams/:ref/share, …/chart/share) to a chat the person picks. */
export function sendPreparedMessage(id: string) {
  postEvent("web_app_send_prepared_message", { id });
}

let start: string | null = null;
let writeAllowed = true;

/** The page the launch's start parameter names (t.me/<bot>?startapp=…), once; null for none. */
export function takeStartPath(): string | null {
  const path = start;
  start = null;
  return path;
}

/**
 * After creating an account in the Mini App: someone who never started the bot can't get its
 * messages (the inactivity warning, announcements), so Telegram asks them whether the bot may write.
 */
export function askWriteAccess() {
  if (!writeAllowed) postEvent("web_app_request_write_access");
}

function parseTheme(json: string | null): ThemeParams | null {
  try {
    const theme = JSON.parse(json ?? "null");
    return theme && typeof theme === "object" ? theme : null;
  } catch {
    return null;
  }
}

/** Running inside a Telegram app (startMiniApp was called). */
let active = false;

/** Sends an event to the Telegram client, as telegram-web-app.js does; a no-op elsewhere. */
export function postEvent(type: string, data?: unknown) {
  const proxy = (window as { TelegramWebviewProxy?: { postEvent(type: string, data: string | undefined): void } }).TelegramWebviewProxy;
  try {
    if (proxy) proxy.postEvent(type, data === undefined ? undefined : JSON.stringify(data));
    else if (framed) window.parent.postMessage(JSON.stringify({ eventType: type, eventData: data ?? "" }), TELEGRAM_WEB);
  } catch {}
}

const handlers = new Map<string, (data: unknown) => void>();

/** Where the Telegram apps deliver their events (theme, insets, the back and settings buttons, the home screen, QR codes, visibility). */
function listen() {
  const receiveEvent = (type: string, data: unknown) => handlers.get(type)?.(data);
  const w = window as unknown as Record<string, unknown> & { Telegram?: { WebView?: object } };
  w.Telegram = { ...w.Telegram, WebView: { ...w.Telegram?.WebView, receiveEvent } };
  w.TelegramGameProxy = { receiveEvent };
  w.TelegramGameProxy_receiveEvent = receiveEvent;
}

/** Telegram's light or dark, from its background colour (as telegram-web-app.js decides). */
function isDark(color: string | undefined): boolean | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color ?? "");
  if (!m) return null;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16)) as [number, number, number];
  return Math.sqrt(0.299 * r * r + 0.587 * g * g + 0.114 * b * b) < 120;
}

/** Follows Telegram's theme rather than the system's (unless one is chosen in Asetukset, see #lib/ui/theme.ts). */
function applyTheme(theme: ThemeParams | null) {
  const dark = isDark(theme?.bg_color);
  if (dark !== null) setPlatformTheme(dark ? "dark" : "light");
  paintTelegram();
}

/** Paints Telegram's header as ours (red, or the page's where there is none), its background as the page, its bottom bar as the tab bar. */
function paintTelegram() {
  const style = getComputedStyle(document.documentElement);
  const [red, back, surface] = ["--color-header", "--color-page", "--color-surface-1"].map((name) => longHex(style.getPropertyValue(name))) as [string, string, string];
  if ([red, back, surface].every((color) => /^#[0-9a-f]{6}$/i.test(color))) {
    // darker while a sheet is open (theme.ts dimBars); the background stays the page's own
    postEvent("web_app_set_header_color", { color: barColor(barIsRed() ? red : back) });
    postEvent("web_app_set_background_color", { color: back });
    postEvent("web_app_set_bottom_bar_color", { color: barColor(surface) });
  }
}

type Inset = { top: number; bottom: number; left: number; right: number };
const SIDES = ["top", "bottom", "left", "right"] as const;

/**
 * Telegram's insets as --tg-inset-*, which app.css folds into --inset-* with the browser's own
 * safe areas: the device's (notch, home indicator) plus, in full screen, Telegram's own buttons.
 */
function trackInsets() {
  const insets: Record<"safe" | "content", Inset> = { safe: { top: 0, bottom: 0, left: 0, right: 0 }, content: { top: 0, bottom: 0, left: 0, right: 0 } };
  const apply = () => {
    for (const side of SIDES) document.documentElement.style.setProperty(`--tg-inset-${side}`, `${insets.safe[side] + insets.content[side]}px`);
  };
  const update = (which: "safe" | "content") => (data: unknown) => {
    const d = (data ?? {}) as Partial<Inset>;
    for (const side of SIDES) insets[which][side] = typeof d[side] === "number" && d[side] >= 0 ? d[side] : 0;
    apply();
  };
  handlers.set("safe_area_changed", update("safe"));
  handlers.set("content_safe_area_changed", update("content"));
  postEvent("web_app_request_safe_area");
  postEvent("web_app_request_content_safe_area");
}

/**
 * Links that leave the site open outside the webview: t.me links in Telegram itself, others (and
 * our own pages asked for in a new tab) in the browser. Same-tab links of the site stay in the app.
 */
function routeLinks() {
  document.addEventListener(
    "click",
    (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      const url = new URL(a.href, location.href);
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      if (url.hostname === "t.me") {
        e.preventDefault();
        postEvent("web_app_open_tg_link", { path_full: url.pathname + url.search });
      } else if (url.origin !== location.origin || a.target === "_blank") {
        e.preventDefault();
        postEvent("web_app_open_link", { url: url.href });
      }
    },
    true, // before SvelteKit's router, which leaves a prevented click alone
  );
}

export type Haptic = "selection" | "light" | "success" | "error";

const VIBRATION: Record<Haptic, number | number[]> = { selection: 6, light: 12, success: 40, error: [40, 60, 40] };
const TELEGRAM_HAPTIC: Record<Haptic, object> = {
  selection: { type: "selection_change" },
  light: { type: "impact", impact_style: "light" },
  success: { type: "notification", notification_type: "success" },
  error: { type: "notification", notification_type: "error" },
};

// iPhones have no navigator.vibrate, but since iOS 18 Safari ticks the Taptic Engine when an
// <input type="checkbox" switch> is toggled, also through its label and from script. One hidden
// switch is kept for it; a kind is played as that many ticks.
const TICKS: Record<Haptic, number> = { selection: 1, light: 1, success: 2, error: 3 };
const TICK_GAP_MS = 110;
let tickLabel: HTMLLabelElement | null = null;

function tick() {
  if (!tickLabel) {
    tickLabel = document.createElement("label");
    tickLabel.hidden = true;
    tickLabel.setAttribute("aria-hidden", "true");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    tickLabel.append(input);
    document.body.append(tickLabel);
  }
  tickLabel.click();
}

/**
 * A tap felt in the hand: Telegram's haptics in the Mini App (they work on iPhones too), the
 * browser's vibration elsewhere (Android), and on iPhones without it a hidden switch's tick (iOS 18+;
 * older ones feel nothing).
 */
export function haptic(kind: Haptic) {
  if (active) return postEvent("web_app_trigger_haptic_feedback", TELEGRAM_HAPTIC[kind]);
  try {
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(VIBRATION[kind]);
    } else if (navigator.maxTouchPoints > 0) {
      // the first at once, while a touch may still count as the user's own (Safari may want that)
      tick();
      for (let i = 1; i < TICKS[kind]; i++) setTimeout(tick, i * TICK_GAP_MS);
    }
  } catch {}
}

let closeHolds = 0;

/**
 * While a form holds unsaved input: Telegram asks before the Mini App is closed. Returns the
 * release; call it when the input is saved or gone (an $effect's cleanup). A no-op outside it.
 */
export function holdClose(): () => void {
  if (!active) return () => {};
  if (closeHolds++ === 0) postEvent("web_app_setup_closing_behavior", { need_confirmation: true });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--closeHolds === 0) postEvent("web_app_setup_closing_behavior", { need_confirmation: false });
  };
}

/** Whether the Mini App is on the phone's home screen; unknown and unsupported when the client can't tell or add it. */
export type HomeScreen = "added" | "missed" | "unknown" | "unsupported";

const homeScreenWatchers = new Set<(status: HomeScreen) => void>();
let homeScreen: HomeScreen | null = null;

function setHomeScreen(status: HomeScreen) {
  homeScreen = status;
  for (const watch of homeScreenWatchers) watch(status);
}

/**
 * Follows the Mini App's home screen shortcut (Telegram's own "add to home screen", which fits
 * the app better than a browser's install). Clients before Bot API 8.0 never answer. Returns the
 * unsubscribe.
 */
export function watchHomeScreen(watch: (status: HomeScreen) => void): () => void {
  if (!active) return () => {};
  homeScreenWatchers.add(watch);
  if (homeScreen) watch(homeScreen);
  postEvent("web_app_check_home_screen");
  return () => homeScreenWatchers.delete(watch);
}

/** Telegram's dialog for adding the shortcut; watchHomeScreen hears whether it was added. */
export function addToHomeScreen() {
  postEvent("web_app_add_to_home_screen");
}

/**
 * Telegram downloads files itself (Bot API 8.0): its apps' webviews ignore <a download>. Use
 * #lib/app/download.ts, which asks the server for a link Telegram can fetch without our cookie.
 */
export const canDownload = () => active && supports("8.0");

/** Telegram's own download of `url` (https, fetched by Telegram), after it asks the person. */
export function downloadFile(url: string, fileName: string) {
  postEvent("web_app_request_file_download", { url, file_name: fileName });
}

/** Telegram's QR code reader (Bot API 6.4); only in the Mini App. */
export const canScanQr = () => active && supports("6.4");

/**
 * Opens Telegram's QR code reader with `text` under it (at most 64 characters) and answers the
 * first code read, or null when the person closed it.
 */
export function scanQr(text: string): Promise<string | null> {
  return new Promise((resolve) => {
    const done = (value: string | null) => {
      handlers.delete("qr_text_received");
      handlers.delete("scan_qr_popup_closed");
      resolve(value);
    };
    handlers.set("qr_text_received", (data) => {
      const text = (data as { data?: unknown } | null)?.data;
      if (typeof text !== "string" || !text) return; // keeps reading
      postEvent("web_app_close_scan_qr_popup");
      done(text);
    });
    handlers.set("scan_qr_popup_closed", () => done(null));
    postEvent("web_app_open_scan_qr_popup", { text: text.slice(0, 64) });
  });
}

/**
 * Minimised into Telegram's bar, the Mini App keeps running and its webview may still call itself
 * visible. Telegram says so (visibility_changed, Bot API 8.0): the document then reads as hidden
 * and a visibilitychange goes out, so what stops in the background (the camera, …) stops there too.
 */
function followVisibility() {
  const state = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get;
  const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden")?.get;
  if (!state || !hidden) return;
  let minimised = false;
  try {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (minimised ? "hidden" : state.call(document)) });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => minimised || hidden.call(document) });
  } catch {
    return;
  }
  handlers.set("visibility_changed", (data) => {
    const away = (data as { is_visible?: unknown } | null)?.is_visible === false;
    if (away === minimised) return;
    const before = document.visibilityState;
    minimised = away;
    if (document.visibilityState !== before) document.dispatchEvent(new Event("visibilitychange"));
  });
}

/** A sent form closes the phone's keyboard, as a native app's does (Bot API 9.1; older clients keep it open). */
function hideKeyboardOnSubmit() {
  document.addEventListener("submit", () => {
    if (supports("9.1")) postEvent("web_app_hide_keyboard");
  });
}

export interface MiniAppControls {
  backButton(visible: boolean): void;
  settingsButton(visible: boolean): void;
}

/**
 * Sets the page up inside a Telegram app: theme, insets, full height, links, Telegram's back
 * button calling `back` and the Settings entry of its ⋯ menu calling `settings`. Returns how to
 * show or hide those two.
 */
export function startMiniApp(launch: Launch, back: () => void, settings: () => void): MiniAppControls {
  active = true;
  listen();
  handlers.set("theme_changed", (data) => {
    const theme = (data as { theme_params?: ThemeParams } | null)?.theme_params ?? null;
    applyTheme(theme);
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ theme, version }));
    } catch {}
  });
  handlers.set("back_button_pressed", back);
  handlers.set("settings_button_pressed", settings);
  handlers.set("home_screen_checked", (data) => {
    const status = (data as { status?: unknown } | null)?.status;
    setHomeScreen(status === "added" || status === "missed" || status === "unsupported" ? status : "unknown");
  });
  handlers.set("home_screen_added", () => setHomeScreen("added"));
  onThemeChange(paintTelegram);
  applyTheme(launch.theme);
  trackInsets();
  routeLinks();
  followVisibility();
  hideKeyboardOnSubmit();
  postEvent("web_app_ready");
  postEvent("web_app_expand");
  // Swiping down closes the app on phones; the board, the chart and Juo's hold have gestures of their own.
  postEvent("web_app_setup_swipe_behavior", { allow_vertical_swipe: false });
  postEvent("web_app_request_theme");
  let backShown: boolean | null = null;
  let settingsShown: boolean | null = null;
  return {
    backButton(visible) {
      if (visible === backShown) return;
      backShown = visible;
      postEvent("web_app_setup_back_button", { is_visible: visible });
    },
    settingsButton(visible) {
      if (visible === settingsShown) return;
      settingsShown = visible;
      postEvent("web_app_setup_settings_button", { is_visible: visible });
    },
  };
}
