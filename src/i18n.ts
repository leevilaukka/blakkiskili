// The bots' language. Every update (Telegram) or interaction (Discord) runs in one language,
// chosen once at its start (`withLocale`), and the string tables in strings.ts (S, D,
// PLATFORM_NAMES) answer in it. Code outside an update (the website, start-up) gets Finnish.
//
// Which language: the account's choice (users.locale), else the platform's language for the person
// (Telegram's language_code, Discord's locale): Finnish for Finnish, Swedish for Swedish, English
// for anything else.
// What a whole group sees (Telegram groups, a server's public answers) is Finnish.
//
// Not in src/lib: AsyncLocalStorage is Node's, and src/lib must stay browser-safe.

import { AsyncLocalStorage } from "node:async_hooks";

export const LOCALES = ["fi", "en", "sv"] as const;
export type Locale = (typeof LOCALES)[number];

/** The locale for `Intl` and `toLocale*String` in each language: Finland's Finnish, British English (24-hour clock, day first) and Finland's Swedish. */
export const INTL_LOCALES: Record<Locale, string> = { fi: "fi-FI", en: "en-GB", sv: "sv-FI" };

/** Where no one's language applies: groups, the website, background work for an account without a choice. */
export const DEFAULT_LOCALE: Locale = "fi";

export const isLocale = (v: unknown): v is Locale => v === "fi" || v === "en" || v === "sv";

const store = new AsyncLocalStorage<{ locale: Locale }>();

/** The language of the update being handled, or Finnish outside one. */
export const currentLocale = (): Locale => store.getStore()?.locale ?? DEFAULT_LOCALE;

/** Runs `fn` (and everything it awaits) in `locale`. */
export function withLocale<T>(locale: Locale, fn: () => T): T {
  return store.run({ locale }, fn);
}

/** Changes the language for the rest of the update being handled (the person just picked one). */
export function switchLocale(locale: Locale): void {
  const s = store.getStore();
  if (s) s.locale = locale;
}

/**
 * The language for a platform's language code (Telegram "fi", "sv", "en-GB"; Discord "fi", "sv-SE",
 * "en-US"): Finnish for Finnish, Swedish for Swedish, English for any other. Without one (Telegram
 * doesn't always send it), Finnish.
 */
export const platformLocale = (code: string | null | undefined): Locale =>
  !code || /^fi(\b|_|-|$)/i.test(code) ? "fi" : /^sv(\b|_|-|$)/i.test(code) ? "sv" : "en";

/**
 * One object that reads from the table of the current language. Its properties are looked up on
 * every access, so take them when the text is needed, never at module load.
 */
export function localized<T extends object>(tables: Record<Locale, T>): T {
  const pick = () => tables[currentLocale()];
  return new Proxy(tables[DEFAULT_LOCALE], {
    get: (_target, key) => Reflect.get(pick(), key),
    has: (_target, key) => Reflect.has(pick(), key),
    ownKeys: () => Reflect.ownKeys(pick()),
    getOwnPropertyDescriptor: (_target, key) => {
      const d = Reflect.getOwnPropertyDescriptor(pick(), key);
      return d && { ...d, configurable: true };
    },
  });
}
