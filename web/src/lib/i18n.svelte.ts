// The site's language: the account's (Me.locale) once signed in, before that this browser's choice
// or its languages. `T.area.key` reads the text in the language in force and is reactive, so read
// it where it is shown (markup, $derived), not into a constant at the top of a script.

import type { Locale } from "../../../shared/api.ts";
import { AREAS, type Texts } from "./i18n/index.ts";

export type { Locale };
export const LOCALES: readonly Locale[] = ["fi", "en"];

const KEY = "kili-lang";

/** Finnish or English from the browser's languages: the first of them that is either; else English. */
export function browserLocale(languages: readonly string[]): Locale {
  for (const l of languages) {
    if (/^fi\b/i.test(l)) return "fi";
    if (/^en\b/i.test(l)) return "en";
  }
  return languages.length ? "en" : "fi";
}

function initial(): Locale {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "fi" || saved === "en") return saved;
  } catch {}
  if (typeof navigator === "undefined") return "fi";
  return browserLocale(navigator.languages?.length ? navigator.languages : [navigator.language]);
}

const state = $state<{ current: Locale }>({ current: initial() });
if (typeof document !== "undefined") document.documentElement.lang = state.current;

/** The language in force (reactive). */
export const lang = {
  get current(): Locale {
    return state.current;
  },
};

/** Switches the site's language and remembers it in this browser (the account's is saved by the caller). */
export function setLocale(locale: Locale) {
  state.current = locale;
  try {
    localStorage.setItem(KEY, locale);
  } catch {}
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** The texts in the language in force: `T.log.title`. */
export const T: Texts = new Proxy({} as Texts, {
  get: (_, area: string) => (AREAS as Record<string, Record<Locale, unknown>>)[area]?.[state.current],
});

/** Fills a text's `{name}` placeholders. */
export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? String(values[k]) : all));

/** A text split at one placeholder, for markup around a value: `{name}` → [before, after]. */
export function around(template: string, key: string): [string, string] {
  const i = template.indexOf(`{${key}}`);
  return i < 0 ? [template, ""] : [template.slice(0, i), template.slice(i + key.length + 2)];
}

/** The locale for Intl and toLocale*String: Finnish, or British English (24-hour clock, day first). */
export const intlLocale = (): string => (state.current === "en" ? "en-GB" : "fi-FI");
