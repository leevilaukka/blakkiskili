// What the Cast sender (routes/cast/send) and the receiver on the TV (routes/cast) say to each
// other, and the choices about how the TV shows the screen. No browser APIs, so bun tests it.

import type { Locale } from "#shared/api.ts";
import { type Accent, accentOf } from "../ui/accents.ts";

/** The switches of the cast menu, in its order, as they are until someone picks. */
export const LOOK = { large: false, qr: false, hideNames: false, sounds: false, oledSaver: true };
export type CastLook = typeof LOOK;
export const LOOK_KEYS = Object.keys(LOOK) as (keyof CastLook)[];

/** Dark until someone picks: a TV is mostly looked at in the evening, and light wears an OLED more. */
export type CastTheme = "dark" | "light";

/** How the TV shows the screen. A switch left out is as in LOOK (a sender or TV from before it). */
export interface CastOptions extends Partial<CastLook> {
  /** The TV's language; without it the TV's own (it has no account to take one from). */
  locale?: Locale;
  /** The TV's accent colour; without it the site's red. */
  accent?: Accent;
  /** Without it dark. */
  theme?: CastTheme;
}

/**
 * Sender to TV: show this screen; change how the one showing is shown; or say how it is shown now
 * (a sender page opened again, `token` being the screen it would cast, if any).
 */
export type CastMessage = ({ type: "screen"; token: string } & CastOptions) | ({ type: "options" } & CastOptions) | { type: "ask"; token?: string };

/** TV to sender, the answer to "ask": never the token, only whether the asker's is the one showing. */
export interface CastState extends Required<CastOptions> {
  type: "state";
  same: boolean;
  /** The group's screen showing (ScreenView.groupId and .ref), so its QR code can be changed from there; left out for a person's. */
  showing?: ShownScreen;
}

export interface ShownScreen {
  group: string;
  screen: string;
}

/** The group's screen a view, or the TV's answer, is of; null when there is none. */
export function shownScreen(group: unknown, screen: unknown): ShownScreen | null {
  return typeof group === "string" && group && typeof screen === "string" && screen ? { group, screen } : null;
}

/** The switches from a message or from storage: anything but true or false is the default. */
export function lookOf(data: unknown): CastLook {
  const from = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const look = { ...LOOK };
  for (const key of LOOK_KEYS) if (typeof from[key] === "boolean") look[key] = from[key];
  return look;
}

/** The accent colour from a message or from storage: one not known here is the site's red. */
export function accentIn(data: unknown): Accent {
  const id = (data as { accent?: unknown } | null | undefined)?.accent;
  return accentOf(typeof id === "string" ? id : null).id;
}

/** Light or dark from a message or from storage: anything but "light" is dark. */
export function themeIn(data: unknown): CastTheme {
  return (data as { theme?: unknown } | null | undefined)?.theme === "light" ? "light" : "dark";
}

/** The choices as this browser saved them; the language only when it was picked for the TV. */
export function parseChoices(raw: string | null): { look: CastLook; accent: Accent; theme: CastTheme; locale: unknown } {
  let data: unknown = null;
  try {
    data = JSON.parse(raw ?? "null");
  } catch {
    // not ours: the defaults
  }
  return { look: lookOf(data), accent: accentIn(data), theme: themeIn(data), locale: (data as { locale?: unknown } | null)?.locale };
}
