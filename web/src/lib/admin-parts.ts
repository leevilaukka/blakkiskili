// What the admin page (routes/admin) and its tabs (components/pages/Admin*.svelte) have in common.

import type { AdminAccount, AdminGroup, RestrictionScope } from "#shared/api.ts";
import { intlLocale } from "./i18n.svelte.ts";

export const PLATFORMS: Record<string, string> = { telegram: "Telegram", discord: "Discord", google: "Google", microsoft: "Microsoft", github: "GitHub", passkey: "Passkey" };

/** Classes: a small count beside a heading, and a list's row. */
export const COUNT = "rounded-sm border border-line px-1.5 text-sm font-medium text-secondary";
export const ROW = "flex justify-between gap-3 border-t border-line-soft py-2.25";

export const percent = (share: number) => share.toLocaleString(intlLocale(), { style: "percent", maximumFractionDigits: 1 });

/** A count with its word: `word` is one of the texts' plurals, `(n) => "tuote" | "tuotetta"`. */
export const plural = (x: number, word: (n: number) => string) => `${x.toLocaleString(intlLocale())} ${word(x)}`;

export interface RestrictionForm {
  login: string;
  /** The account the form is for: found by a login, or picked from a list. */
  target: (Pick<AdminAccount, "ref" | "name" | "fullName"> & Partial<AdminAccount>) | null;
  scope: RestrictionScope;
  hours: number | null;
}

export interface GroupLimitForm {
  link: string;
  /** The group the form is for: found by a link, or picked from the list. */
  group: AdminGroup | null;
  /** What is chosen in the form; null: the ordinary limit. */
  limit: number | null;
}
