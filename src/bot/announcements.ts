// Periodic job: send "push: true" announcements as Web Push once their publishedAt has passed.
// A successful push is delivery: the announcement is marked seen for that account, so the website
// banner and the bot's private message don't repeat it. Transient failures are retried next run.

import type { Services } from "../services/index.ts";
import type { PushMessage, PushSender } from "../web/webpush.ts";
import { announcementText } from "../web/announcements.ts";
import { S } from "../strings.ts";
import { pushToAccount } from "./notify.ts";

const SEND_INTERVAL_MS = 50;

export interface AnnouncementJobResult {
  accounts: number;
  sent: number;
  failed: number;
}

export async function runAnnouncementJob(
  services: Services,
  push: PushSender,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<AnnouncementJobResult> {
  const result: AnnouncementJobResult = { accounts: 0, sent: 0, failed: 0 };

  for (const accountId of services.push.accounts()) {
    const profile = services.accounts.get(accountId);
    if (!profile) continue;
    const due = services.announcements.unseen(profile).filter((a) => a.push);
    if (due.length === 0) continue;
    result.accounts += 1;

    for (const a of due) {
      const message: PushMessage = {
        title: S.announcement_push_title,
        body: announcementText(a.text),
        url: "/",
        tag: `announcement-${a.id}`,
      };
      // gone: the subscriptions were removed as dead; failed: retry next run; none: unsubscribed.
      if ((await pushToAccount(services, push, accountId, message)) === "ok") {
        services.announcements.markSeen(accountId, [a.id]);
        result.sent += 1;
      } else {
        result.failed += 1;
      }
      await sleep(SEND_INTERVAL_MS);
    }
  }

  return result;
}
