// The site's language: the account's (Me.locale) once signed in, before that this browser's choice
// or its languages. `T.area.key` reads the text in the language in force and is reactive, so read
// it where it is shown (markup, $derived), not into a constant at the top of a script.

import type { Locale } from "#shared/api.ts";
import { AREAS, type Texts } from "./i18n/index.ts";

export type { Locale };
export const LOCALES: readonly Locale[] = ["fi", "en", "sv"];

/** Each language's own name, as the language pickers show it. */
export const LANGUAGE_NAMES: Record<Locale, string> = { fi: "Suomi", en: "English", sv: "Svenska" };
/** The sign-in page's link to a language, in that language. */
export const LANGUAGE_LINKS: Record<Locale, string> = { fi: "Suomeksi", en: "In English", sv: "På svenska" };

const KEY = "kili-lang";
/** A language from an address's ?lang= (a search result, a shared link): this tab's, unless one was chosen. */
const TAB_KEY = "kili-lang-tab";

export const isLocale = (v: unknown): v is Locale => v === "fi" || v === "en" || v === "sv";

/** "fi", "en" or "sv" from a URL's ?lang=; null without, or anything else. */
export function localeOfUrl(url: URL): Locale | null {
  const l = url.searchParams.get("lang");
  return isLocale(l) ? l : null;
}

/** Finnish, Swedish or English from the browser's languages: the first of them that is one; else English. */
export function browserLocale(languages: readonly string[]): Locale {
  for (const l of languages) {
    if (/^fi\b/i.test(l)) return "fi";
    if (/^sv\b/i.test(l)) return "sv";
    if (/^en\b/i.test(l)) return "en";
  }
  return languages.length ? "en" : "fi";
}

/** The language chosen in this browser (Settings, or the account's, which the layout saves); null if none. */
function chosen(): Locale | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (isLocale(saved)) return saved;
  } catch {}
  return null;
}

/**
 * The language to start in: one chosen in this browser first, so a link or search result in the
 * other language never overrides it; else the address's ?lang= (kept for this tab), then the
 * browser's languages. A crawler has no choice saved, so ?lang= decides what it sees.
 */
function initial(): Locale {
  const saved = chosen();
  if (saved) return saved;
  try {
    const fromUrl = typeof location === "undefined" ? null : localeOfUrl(new URL(location.href));
    if (fromUrl) sessionStorage.setItem(TAB_KEY, fromUrl);
    const tab = fromUrl ?? sessionStorage.getItem(TAB_KEY);
    if (isLocale(tab)) return tab;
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

/** Switches this page's language without remembering it (the Cast receiver stores nothing). */
export function showLocale(locale: Locale) {
  state.current = locale;
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** Switches the site's language and remembers it in this browser (the account's is saved by the caller). */
export function setLocale(locale: Locale) {
  showLocale(locale);
  try {
    localStorage.setItem(KEY, locale);
    sessionStorage.removeItem(TAB_KEY);
  } catch {}
}

/**
 * An address's ?lang= (the layout calls it after every navigation): the language for this tab,
 * not remembered past it, unless one was chosen in this browser, which always wins (as does an
 * account's own, Me.locale, once signed in). Returns the address without it, to replace the one
 * shown, or null when it had none.
 */
export function takeUrlLocale(url: URL): URL | null {
  if (!url.searchParams.has("lang")) return null;
  const locale = localeOfUrl(url);
  if (locale && !chosen()) {
    showLocale(locale);
    try {
      sessionStorage.setItem(TAB_KEY, locale);
    } catch {}
  }
  const stripped = new URL(url);
  stripped.searchParams.delete("lang");
  return stripped;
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

const INTL: Record<Locale, string> = { fi: "fi-FI", en: "en-GB", sv: "sv-FI" };

/** The locale for Intl and toLocale*String: Finland's Finnish or Swedish, or British English (24-hour clock, day first). */
export const intlLocale = (locale: Locale = state.current): string => INTL[locale];

/** A preset's name in the language in force (the Finnish one where it has no other). */
export const presetLabel = (p: { name: string; nameEn?: string; nameSv?: string }): string =>
  (state.current === "en" && p.nameEn) || (state.current === "sv" && p.nameSv) || p.name;
