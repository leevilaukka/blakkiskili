// What a restricted account sees, and what a suspended one (scope "all") may still do, for both
// bots (src/services/restrictions.ts has the restrictions themselves). Platform-neutral: the
// Telegram middleware in index.ts and the Discord handler in src/discord/bot.ts use these.

import { dateTime, fmt } from "../lib/format.ts";
import type { Restriction } from "../services/restrictions.ts";
import { S } from "../strings.ts";
import { btn, type View } from "./ui.ts";

/** "15.12.2026 18:00 asti", or "toistaiseksi". */
export const restrictionWhen = (r: Pick<Restriction, "until">) => (r.until === null ? S.restricted.forever : fmt(S.restricted.until, { date: dateTime(r.until) }));

/** What the restriction stops, and until when (Telegram HTML). */
export const restrictionText = (r: Restriction) => fmt(S.restricted[r.scope], { when: restrictionWhen(r) });

/**
 * Commands a suspended account may still use: getting its data, the texts about the service
 * (help, terms, privacy), seeing what is stored and leaving a group's listings.
 */
export const SUSPENSION_EXEMPT_COMMANDS: ReadonlySet<string> = new Set(["tiedot", "data", "whoami", "poistu", "help", "komennot", "terms", "about"]);

/** Menu nodes a suspended account may still open: deleting the account, and help with the privacy text and what's new. */
export const SUSPENSION_EXEMPT_NODES: ReadonlySet<string> = new Set(["ad", "ad1", "ad2", "h", "hg", "hf", "hp", "hu"]);

/** The answer to anything else a suspended account tries. */
export function suspendedView(r: Restriction): View {
  return {
    text: restrictionText(r),
    keyboard: [[btn(S.restricted.help_button, "h")], [btn(S.restricted.delete_button, "ad")]],
  };
}
