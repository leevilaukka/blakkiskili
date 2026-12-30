// Tells every admin what an admin did with their rights (src/services/adminactions.ts): who did it
// and what, never whose account or which group it was about.
//
// The first is sent at once and what follows within a minute together, so tidying up twenty
// products is two messages, and Telegram's limits don't drop any.

import { DEFAULT_LOCALE, withLocale } from "../i18n.ts";
import { fmt, raw } from "../lib/format.ts";
import { MINUTE_MS } from "../lib/units.ts";
import type { AdminAction } from "../services/adminactions.ts";
import type { Services } from "../services/index.ts";
import { S } from "../strings.ts";
import { restrictionWhen } from "./restricted.ts";

/** Lines in one message (Telegram takes 4096 characters); the rest are counted. */
const LINES_MAX = 25;

export class AdminNotices {
  private readonly waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; lines: string[] }>();

  constructor(
    private readonly services: Services,
    /** To every admin, on both platforms. Never throws. */
    private readonly send: (html: string) => Promise<void>,
    private readonly gatherMs = MINUTE_MS,
  ) {}

  tell(adminId: string, action: AdminAction): void {
    // To the admins, so in Finnish whatever this one's language.
    const line = withLocale(DEFAULT_LOCALE, () => actionLine(action));
    console.log(`Admin action: ${action.kind}`);
    const gathering = this.waiting.get(adminId);
    if (gathering) {
      gathering.lines.push(line);
      return;
    }
    void this.say(adminId, [line]);
    this.gather(adminId);
  }

  /** Sends what is still waiting (a clean stop). */
  async flush(): Promise<void> {
    const all = [...this.waiting];
    this.waiting.clear();
    await Promise.all(all.map(([adminId, { timer, lines }]) => (clearTimeout(timer), lines.length ? this.say(adminId, lines) : undefined)));
  }

  private gather(adminId: string) {
    const timer = setTimeout(() => {
      const { lines } = this.waiting.get(adminId)!;
      this.waiting.delete(adminId);
      if (lines.length === 0) return;
      void this.say(adminId, lines);
      this.gather(adminId); // still busy: the next ones wait for each other too
    }, this.gatherMs);
    timer.unref?.();
    this.waiting.set(adminId, { timer, lines: [] });
  }

  private say(adminId: string, lines: string[]): Promise<void> {
    return this.send(
      withLocale(DEFAULT_LOCALE, () => {
        const more = lines.length - LINES_MAX;
        const shown = more > 0 ? [...lines.slice(0, LINES_MAX), fmt(S.admin_notice.more, { count: more })] : lines;
        return fmt(S.admin_notice.message, {
          name: this.services.accounts.get(adminId)?.name ?? "?",
          actions: raw(shown.map((l) => `- ${l}`).join("\n")),
        });
      }),
    );
  }
}

/** One action as HTML, in the current language. */
function actionLine(a: AdminAction): string {
  const T = S.admin_notice;
  switch (a.kind) {
    case "find":
      return a.found ? T.find : T.find_none;
    case "restrict":
      return fmt(T.restrict, { scope: T.scopes[a.scope], until: restrictionWhen(a) });
    case "lift":
      return fmt(T.lift, { scope: T.scopes[a.scope] });
    case "verify":
    case "unverify":
    case "feedback_cleared":
      return T[a.kind];
    case "find_group":
      return a.found ? T.find_group : T.find_group_none;
    case "group_limit":
      return fmt(T.group_limit, { limit: a.limit });
    default:
      return fmt(T[a.kind], { name: a.name, ean: a.ean });
  }
}
