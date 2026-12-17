// The installed app's icon badge: how many drinks the evening has had while the estimate is above
// zero, as a native app's unread count. Off unless chosen in Asetukset (this browser's localStorage),
// since anyone who sees the phone's home screen sees it. The Badging API works in installed apps on
// iPhones (iOS 16.4+, which ask for notification permission for it) and on computers. Android's
// Chrome has setAppBadge too, but it does nothing there (Android shows only a dot, for
// notifications), so it isn't offered on Android.
//
// Nothing runs while the app is closed: the number is set when the app opens, when a drink is logged
// or taken back, and when the home page's live estimate changes, and it clears itself at the
// sober time while the app is open. Closed, it keeps the last number until the app is opened again.

import type { Dashboard } from "../../../shared/api.ts";
import { api } from "./api.ts";
import { standalone } from "./install.svelte.ts";

const KEY = "kili-badge";
const MAX_TIMER_MS = 2 ** 31 - 1;

type BadgeNavigator = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
const nav = () => navigator as BadgeNavigator;

/** The browser can badge the installed app's icon, and this is the installed app. */
export const badgeSupported = () =>
  typeof navigator !== "undefined" && typeof nav().setAppBadge === "function" && !/Android/i.test(navigator.userAgent) && standalone();

export function badgeOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

/** iPhones show a badge only with notification permission. */
export const badgeNeedsPermission = () => typeof Notification !== "undefined" && /iP(hone|ad|od)/.test(navigator.userAgent) && Notification.permission !== "granted";

/** Turns the badge on or off (Asetukset); false if the permission it needs was refused. */
export async function chooseBadge(on: boolean): Promise<boolean> {
  if (on && badgeNeedsPermission() && (await Notification.requestPermission()) !== "granted") return false;
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {}
  await updateBadge();
  return true;
}

let soberTimer: ReturnType<typeof setTimeout> | undefined;

/** Sets the number from the dashboard (fetched when not given); clears it when off or sober. */
export async function updateBadge(dash?: Dashboard): Promise<void> {
  if (!badgeSupported()) return;
  clearTimeout(soberTimer);
  try {
    if (!badgeOn()) return void (await nav().clearAppBadge?.());
    dash ??= await api.dashboard();
    const count = dash.soberAt === null ? 0 : dash.session.drinks.length;
    if (count > 0) await nav().setAppBadge!(count);
    else await nav().clearAppBadge?.();
    // Sober while the app is still open: the number goes then.
    if (dash.soberAt !== null) soberTimer = setTimeout(() => void updateBadge(), Math.min(MAX_TIMER_MS, dash.soberAt - dash.now + 1000));
  } catch {
    // offline or refused: the number stays as it was
  }
}

/** Signed out or the account deleted: the number isn't theirs to show any more. */
export function clearBadge() {
  clearTimeout(soberTimer);
  if (typeof navigator !== "undefined") void nav().clearAppBadge?.().catch(() => {});
}
