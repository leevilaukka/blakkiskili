// Periodic job: send "push: true" announcements once their publishedAt has passed, on the channel
// notifyAccount picks (Telegram, then Discord DM, then Web Push). A delivery is marked seen, so
// neither the bots nor the website banner repeat it. Transient failures are retried next run.
// Accounts no channel can reach keep it unseen, for the banner or their next use of a bot, and so
// do accounts that turned announcement messages off (Settings, Profile.announcementMessages).
// An unreachable account is marked in the database (users.announcements_unreachable_at), so a
// restart doesn't try every blocked bot again; a newer announcement gets one more try.

import { currentLocale, withLocale } from "../i18n.ts";
import { fmt, longDate, raw } from "../lib/format.ts";
import { S } from "../strings.ts";
import { announcementText } from "../server/announcements.ts";
import { notifyAccount, type NotifyDeps } from "./notify.ts";
import { announcementIn, announcementKeyboard, announcementPage } from "../services/announcements.ts";

const SEND_INTERVAL_MS = 50;

export interface AnnouncementJobResult {
  accounts: number;
  sent: number;
  undeliverable: number;
  failed: number;
}

export async function runAnnouncementJob(
  deps: NotifyDeps,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<AnnouncementJobResult> {
  const { services } = deps;
  const result: AnnouncementJobResult = { accounts: 0, sent: 0, undeliverable: 0, failed: 0 };

  for (const accountId of services.announcements.pushCandidates()) {
    const profile = services.accounts.get(accountId);
    if (!profile?.announcementMessages) continue;
    const due = services.announcements.pushDue(profile);
    if (due.length === 0) continue;
    result.accounts += 1;

    for (const a of due) {
      // In the account's language, with the English text when the announcement has one.
      const message = withLocale(services.accounts.localeOf(accountId), () => {
        const text = announcementIn(a, currentLocale());
        return {
          telegram: fmt(S.announcement, { date: longDate(a.publishedAt), text: raw(text) }),
          keyboard: announcementKeyboard([a], currentLocale()),
          telegramKeyboard: announcementKeyboard([a], currentLocale(), deps.appLink),
          push: { title: S.announcement_push_title, body: announcementText(text), url: announcementPage(a, deps.webOrigin), tag: `announcement-${a.id}` },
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
        services.announcements.markUnreachable(accountId, due.at(-1)!.id);
        result.undeliverable += 1;
      } else {
        result.failed += 1;
      }
      break;
    }
  }

  return result;
}
