// Which language the bots use with a person (src/i18n.ts): the account's choice, else one picked
// before registering (the start menu's language button), else Finnish. The platform's language
// doesn't decide. Shared by the Telegram and Discord bots; messages a whole group sees are Finnish.

import { DEFAULT_LOCALE, type Locale } from "../i18n.ts";
import type { Profile } from "../services/accounts.ts";
import { DAY_MS } from "../lib/units.ts";

/**
 * Languages picked before an account exists, by login key, until registration stores them in the
 * account. In memory only and for a day: after a restart it is Finnish again.
 */
const chosenBeforeAccount = new Map<string, { locale: Locale; at: number }>();
const MAX_REMEMBERED = 10_000;

/** Remembers the language someone without an account picked. */
export function rememberLanguage(identityId: string, locale: Locale, now: number): void {
  for (const [id, c] of chosenBeforeAccount) if (now - c.at > DAY_MS) chosenBeforeAccount.delete(id);
  if (chosenBeforeAccount.size >= MAX_REMEMBERED) chosenBeforeAccount.delete(chosenBeforeAccount.keys().next().value!);
  chosenBeforeAccount.delete(identityId);
  chosenBeforeAccount.set(identityId, { locale, at: now });
}

/** The language of a person's own answers. */
export function personalLocale(profile: Profile | null, identityId: string | null, now: number): Locale {
  if (profile?.locale) return profile.locale;
  const chosen = identityId ? chosenBeforeAccount.get(identityId) : undefined;
  if (chosen && now - chosen.at <= DAY_MS) return chosen.locale;
  return DEFAULT_LOCALE;
}
