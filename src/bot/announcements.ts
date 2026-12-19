// Periodic job: send "push: true" announcements once their publishedAt has passed, on the channel
// notifyAccount picks (Telegram, then Discord DM, then Web Push). A delivery is marked seen, so
// neither the bots nor the website banner repeat it. Transient failures are retried next run.
// Accounts no channel can reach keep it unseen, for the banner or their next use of a bot, and so
// do accounts that turned announcement messages off (Settings, Profile.announcementMessages).

import { currentLocale, withLocale } from "../i18n.ts";
import { fmt, longDate, raw } from "../lib/format.ts";
import type { Services } from "../services/index.ts";
import { S } from "../strings.ts";
import { announcementText } from "../web/announcements.ts";
import { notifyAccount, type NotifyDeps } from "./notify.ts";
import { announcementIn } from "../services/announcements.ts";

const SEND_INTERVAL_MS = 50;

export interface AnnouncementJobResult {
  accounts: number;
  sent: number;
  undeliverable: number;
  failed: number;
}

/** Announcements found undeliverable, so a blocked bot isn't tried again every run (until a restart). */
const givenUp = new WeakMap<Services, Set<string>>();

export async function runAnnouncementJob(
  deps: NotifyDeps,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<AnnouncementJobResult> {
  const { services } = deps;
  const result: AnnouncementJobResult = { accounts: 0, sent: 0, undeliverable: 0, failed: 0 };
  const skip = givenUp.get(services) ?? new Set<string>();
  givenUp.set(services, skip);

  const accounts = new Set([...services.identities.accountsOn("telegram", "discord"), ...services.push.accounts()]);
  for (const accountId of accounts) {
    const profile = services.accounts.get(accountId);
    if (!profile?.announcementMessages) continue;
    const due = services.announcements.unseen(profile).filter((a) => a.push && !skip.has(`${accountId}:${a.id}`));
    if (due.length === 0) continue;
    result.accounts += 1;

    for (const [index, a] of due.entries()) {
      // In the account's language, with the English text when the announcement has one.
      const message = withLocale(services.accounts.localeOf(accountId), () => {
        const text = announcementIn(a, currentLocale());
        return {
          telegram: fmt(S.announcement, { date: longDate(a.publishedAt), text: raw(text) }),
          push: { title: S.announcement_push_title, body: announcementText(text), url: "/", tag: `announcement-${a.id}` },
        };
      });
      const outcome = await notifyAccount(deps, accountId, message);
      await sleep(SEND_INTERVAL_MS);
      if (outcome.status === "ok") {
        services.announcements.markSeen(accountId, [a.id]);
        result.sent += 1;
        continue;
      }
      // The rest wouldn't get through either; stopping also keeps them in order.
      if (outcome.status === "undeliverable") {
        for (const rest of due.slice(index)) skip.add(`${accountId}:${rest.id}`);
        result.undeliverable += 1;
      } else {
        result.failed += 1;
      }
      break;
    }
  }

  return result;
}
