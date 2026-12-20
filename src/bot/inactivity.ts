// Periodic job: warn inactive users by private message or Web Push, then delete their accounts.

import { withLocale } from "../i18n.ts";
import type { Api } from "grammy";
import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import type { PushMessage, PushSender } from "../server/webpush.ts";
import { fmt } from "../lib/format.ts";
import { S } from "../strings.ts";
import { retentionParams } from "./context.ts";
import { notifyAccount } from "./notify.ts";
import type { DiscordApi } from "../discord/api.ts";

const SEND_INTERVAL_MS = 50; // stay well under Telegram's ~30 messages/second limit

export interface JobResult {
  warned: number;
  undeliverable: number;
  failed: number;
  deleted: number;
}

/**
 * Warns the accounts due for one. A Telegram login is tried first, then a Discord login (a DM);
 * an account without either (or whose bots can't reach it) gets a Web Push if it turned notifications on in the settings — that is
 * how accounts made with Google, Microsoft or a passkey can still be warned before deletion.
 */
export async function runInactivityJob(
  api: Api,
  services: Services,
  config: Config,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
  push?: PushSender,
  discord?: DiscordApi,
): Promise<JobResult> {
  const policy = config.inactivity;
  const result: JobResult = { warned: 0, undeliverable: 0, failed: 0, deleted: 0 };
  if (policy.deleteAfterDays <= 0) return result;

  // In the account's language (src/i18n.ts).
  const messages = (accountId: string) =>
    withLocale(services.accounts.localeOf(accountId), () => {
      const push: PushMessage = {
        title: S.inactivity_push_title,
        body: fmt(S.inactivity_push_body, retentionParams(config)),
        url: "/settings",
        tag: "inactivity",
        // Opening any page keeps the account (the site's use resets the clock); the data is in Asetukset.
        actions: [
          { action: "keep", title: S.inactivity_push_keep, url: "/" },
          { action: "data", title: S.inactivity_push_data, url: "/settings#tietosi" },
        ],
      };
      return { telegram: fmt(S.inactivity_warning, retentionParams(config)), push };
    });

  for (const target of services.inactivity.dueForWarning(policy)) {
    const outcome = await notifyAccount({ api, services, push, discord }, target.userId, messages(target.userId));
    if (outcome.telegramAttempted) await sleep(SEND_INTERVAL_MS);

    if (outcome.status === "ok") {
      services.inactivity.markWarned(target.userId);
      result.warned += 1;
    } else if (outcome.status === "failed") {
      // A transient error on both channels: leave the account due and retry next run.
      result.failed += 1;
    } else {
      // No channel can reach them: no login, the bot is blocked, and no live subscription.
      // Marking the warning as given lets the account be deleted after the notice period, as
      // before Web Push existed.
      services.inactivity.markWarned(target.userId);
      result.undeliverable += 1;
    }
  }

  result.deleted = services.inactivity.purge(policy);
  return result;
}
