// Periodic job: warn inactive users by private message or Web Push, then delete their accounts.

import { GrammyError, type Api } from "grammy";
import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import type { PushMessage, PushSender } from "../web/webpush.ts";
import { fmt } from "../lib/format.ts";
import { S } from "../strings.ts";
import { retentionParams } from "./context.ts";

const SEND_INTERVAL_MS = 50; // stay well under Telegram's ~30 messages/second limit

export interface JobResult {
  warned: number;
  undeliverable: number;
  failed: number;
  deleted: number;
}

/**
 * Warns the accounts due for one. A Telegram login is tried first; an account without one (or
 * whose bot is blocked) gets a Web Push if it turned notifications on in the settings — that is
 * how accounts made with Google, Microsoft or a passkey can still be warned before deletion.
 */
export async function runInactivityJob(
  api: Api,
  services: Services,
  config: Config,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
  push?: PushSender,
): Promise<JobResult> {
  const policy = config.inactivity;
  const result: JobResult = { warned: 0, undeliverable: 0, failed: 0, deleted: 0 };
  if (policy.deleteAfterDays <= 0) return result;

  const text = fmt(S.inactivity_warning, retentionParams(config));
  const pushMessage: PushMessage = {
    title: S.inactivity_push_title,
    body: fmt(S.inactivity_push_body, retentionParams(config)),
    url: "/settings",
    tag: "inactivity",
  };

  for (const target of services.inactivity.dueForWarning(policy)) {
    const telegram = target.contacts.find((c) => c.platform === "telegram");
    let telegramGone = false;
    if (telegram) {
      try {
        await api.sendMessage(Number(telegram.address), text, { parse_mode: "HTML" });
        services.inactivity.markWarned(target.userId);
        result.warned += 1;
        await sleep(SEND_INTERVAL_MS);
        continue;
      } catch (err) {
        // 403: blocked the bot / deactivated; 400: chat not found. Fall back to Web Push.
        if (err instanceof GrammyError && (err.error_code === 403 || err.error_code === 400)) telegramGone = true;
        // Anything else (network, 429) is retried next run, but try Web Push now anyway.
        await sleep(SEND_INTERVAL_MS);
      }
    }

    const pushed = push ? await warnByPush(push, services, target.userId, pushMessage) : "none";
    if (pushed === "ok") {
      services.inactivity.markWarned(target.userId);
      result.warned += 1;
    } else if (pushed === "failed" || (pushed !== "ok" && telegram && !telegramGone)) {
      // Telegram had a transient failure and there was no push to deliver: retry next run.
      result.failed += 1;
    } else {
      // No channel can reach them: no contact at all, the bot is blocked, and no live
      // subscription. Marking the warning as given lets the account be deleted after the notice
      // period, as before Web Push existed.
      services.inactivity.markWarned(target.userId);
      result.undeliverable += 1;
    }
  }

  result.deleted = services.inactivity.purge(policy);
  return result;
}

/** Sends to every subscription of the account; forgets the ones the push service says ended. */
async function warnByPush(
  push: PushSender,
  services: Services,
  accountId: string,
  message: PushMessage,
): Promise<"ok" | "gone" | "failed" | "none"> {
  const subscriptions = services.push.list(accountId);
  if (subscriptions.length === 0) return "none";
  let ok = 0;
  let failed = 0;
  for (const sub of subscriptions) {
    const result = await push.send(sub, message);
    if (result === "ok") ok += 1;
    else if (result === "gone") services.push.remove(sub.endpointHash);
    else failed += 1;
  }
  if (ok > 0) return "ok";
  return failed > 0 ? "failed" : "gone";
}
