// A person's own "/" menu in their private chat with the bot. The menus Telegram shows by language
// (publishCommandMenus: Finnish by default, English for English Telegram) are right for most; this
// sets a chat's own list when the account's language differs from what its Telegram language would
// show (English Telegram keeping the bot in Finnish, or any other Telegram language choosing
// English), and takes it away when they agree again. A chat's own list wins over the language ones.
//
// Done after a private update, when the language Telegram passes (language_code) is known, and
// straight away when the language is chosen on the website (PATCH /api/me), checked against
// Telegram's language at the next update. What was set is kept in memory for this run only: the
// first update of a run sets or removes the list once, which also refreshes it after the commands
// change and clears one left by a deleted account or an unlinked login.

import type { Api } from "grammy";
import type { Config } from "../config.ts";
import type { Locale } from "../i18n.ts";
import { describeError } from "../lib/redact.ts";
import { commandMenus } from "./commands.ts";

/** The menu Telegram shows from the language lists alone: English for English Telegram, else Finnish. */
export const menuLocaleFor = (languageCode: string | null | undefined): Locale =>
  languageCode && /^en\b/i.test(languageCode) ? "en" : languageCode && /^sv\b/i.test(languageCode) ? "sv" : "fi";

export class PersonalMenus {
  /** Per Telegram user: the chat's own list this run has set (a language) or removed (null). */
  private readonly done = new Map<number, Locale | null>();

  constructor(
    private readonly api: () => Pick<Api, "setMyCommands" | "deleteMyCommands">,
    private readonly config: Config,
  ) {}

  /** After a private update: `accountLocale` is the account's language, null without an account. */
  async follow(userId: number, accountLocale: Locale | null, languageCode: string | null | undefined): Promise<void> {
    const want = accountLocale && accountLocale !== menuLocaleFor(languageCode) ? accountLocale : null;
    if (this.done.has(userId) && this.done.get(userId) === want) return;
    await this.apply(userId, want);
  }

  /** The language was chosen outside the chat (the website): the list in it now, checked at the next update. */
  async chosen(userId: number, locale: Locale): Promise<void> {
    await this.apply(userId, locale);
    this.done.delete(userId);
  }

  private async apply(userId: number, locale: Locale | null) {
    this.done.set(userId, locale);
    const scope = { type: "chat", chat_id: userId } as const;
    try {
      if (locale) await this.api().setMyCommands(commandMenus(this.config, locale).private, { scope });
      else await this.api().deleteMyCommands({ scope });
    } catch (e) {
      this.done.delete(userId); // tried again at their next update
      console.warn("Could not set a chat's command menu:", describeError(e));
    }
  }
}
