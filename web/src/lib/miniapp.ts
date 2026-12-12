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

import { startPath } from "../../../shared/startapp.ts";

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

/** Opens Telegram's dialog for sending a message the bot prepared (POST …/jam/share) to a chat the person picks. */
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

/** Sends an event to the Telegram client, as telegram-web-app.js does; a no-op elsewhere. */
export function postEvent(type: string, data?: unknown) {
  const proxy = (window as { TelegramWebviewProxy?: { postEvent(type: string, data: string | undefined): void } }).TelegramWebviewProxy;
  try {
    if (proxy) proxy.postEvent(type, data === undefined ? undefined : JSON.stringify(data));
    else if (framed) window.parent.postMessage(JSON.stringify({ eventType: type, eventData: data ?? "" }), TELEGRAM_WEB);
  } catch {}
}

const handlers = new Map<string, (data: unknown) => void>();

/** Where the Telegram apps deliver their events (theme, insets, the back button). */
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

/** Follows Telegram's theme rather than the system's, and paints Telegram's header and background to match the page. */
function applyTheme(theme: ThemeParams | null) {
  const dark = isDark(theme?.bg_color);
  if (dark !== null) document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  const surface = getComputedStyle(document.documentElement).getPropertyValue("--color-surface-1").trim();
  if (/^#[0-9a-f]{6}$/i.test(surface)) {
    postEvent("web_app_set_header_color", { color: surface });
    postEvent("web_app_set_background_color", { color: surface });
    postEvent("web_app_set_bottom_bar_color", { color: surface });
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

/**
 * Sets the page up inside a Telegram app: theme, insets, full height, links, and Telegram's back
 * button calling `back`. Returns how to show or hide that button.
 */
export function startMiniApp(launch: Launch, back: () => void): { backButton(visible: boolean): void } {
  listen();
  handlers.set("theme_changed", (data) => {
    const theme = (data as { theme_params?: ThemeParams } | null)?.theme_params ?? null;
    applyTheme(theme);
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ theme, version }));
    } catch {}
  });
  handlers.set("back_button_pressed", back);
  applyTheme(launch.theme);
  trackInsets();
  routeLinks();
  postEvent("web_app_ready");
  postEvent("web_app_expand");
  // Swiping down closes the app on phones; the board, the chart and Juo's hold have gestures of their own.
  postEvent("web_app_setup_swipe_behavior", { allow_vertical_swipe: false });
  postEvent("web_app_request_theme");
  let shown: boolean | null = null;
  return {
    backButton(visible) {
      if (visible === shown) return;
      shown = visible;
      postEvent("web_app_setup_back_button", { is_visible: visible });
    },
  };
}
