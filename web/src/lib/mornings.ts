// The morning after (src/lib/hangover.ts on the server): the faces of the five ratings, and a
// night's name for the page and the home page's card.

import type { HangoverRating } from "../../../shared/api.ts";
import { intlLocale } from "./i18n.svelte.ts";

/** 0 fine … 4 awful, as the ratings' texts (T.hangovers.ratings) go. */
export const FACES = ["😊", "🙂", "😐", "😣", "🤢"] as const;
export const RATINGS: readonly HangoverRating[] = [0, 1, 2, 3, 4];

/** "la 19.12." / "Sat, 12/19": the evening the night began. */
export const nightName = (from: number) => new Date(from).toLocaleDateString(intlLocale(), { weekday: "short", day: "numeric", month: "numeric" });

/** The home page's card was waved away for this night, in this browser (nothing is sent). */
const dismissKey = (night: string) => `kili-morning-${night}`;
export function wasDismissed(night: string): boolean {
  try {
    return localStorage.getItem(dismissKey(night)) === "1";
  } catch {
    return false;
  }
}
export function dismiss(night: string): void {
  try {
    localStorage.setItem(dismissKey(night), "1");
  } catch {
    // private mode: it shows again next time, which is harmless
  }
}
