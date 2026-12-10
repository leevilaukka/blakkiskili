// Periodic job: "push: true" announcements (src/announcements.ts) as a Discord DM to accounts whose
// only chat login is Discord. Accounts with a Telegram login get them from the Telegram bot on
// their next use, as before. A sent DM is delivery: the announcement is marked seen, so neither
// the next interaction nor the website banner repeats it. Closed DMs are left to those; other
// failures are retried next run.

import { fmt, longDate, raw } from "../lib/format.ts";
import type { Services } from "../services/index.ts";
import { S } from "../strings.ts";
import type { DiscordApi } from "./api.ts";
import { dmAccount } from "./notify.ts";

const SEND_INTERVAL_MS = 50;

export interface DiscordAnnouncementResult {
  accounts: number;
  sent: number;
  closed: number;
  failed: number;
}

export async function runDiscordAnnouncementJob(
  api: DiscordApi,
  services: Services,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<DiscordAnnouncementResult> {
  const result: DiscordAnnouncementResult = { accounts: 0, sent: 0, closed: 0, failed: 0 };
  for (const accountId of services.identities.accountsOnlyOn("discord", "telegram")) {
    const profile = services.accounts.get(accountId);
    if (!profile) continue;
    const due = services.announcements.unseen(profile).filter((a) => a.push);
    if (due.length === 0) continue;
    result.accounts += 1;
    for (const a of due) {
      const r = await dmAccount(api, services, accountId, fmt(S.announcement, { date: longDate(a.publishedAt), text: raw(a.text) }));
      if (r === "ok") {
        services.announcements.markSeen(accountId, [a.id]);
        result.sent += 1;
      } else if (r === "closed") {
        result.closed += 1;
        break; // the rest wouldn't get through either
      } else result.failed += 1;
      await sleep(SEND_INTERVAL_MS);
    }
  }
  return result;
}
