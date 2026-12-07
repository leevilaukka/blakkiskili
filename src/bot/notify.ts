// Sends one notification to one account, on whichever channel can reach it. Telegram comes first
// (a private message), then Web Push for accounts without one or whose bot is blocked. New
// notification types call notifyAccount instead of reimplementing the fallbacks.

import { GrammyError, type Api } from "grammy";
import type { Services } from "../services/index.ts";
import type { PushMessage, PushSender } from "../web/webpush.ts";

/** What can be sent to one account: a Telegram HTML message and/or a Web Push notification. */
export interface AccountNotification {
  telegram?: string;
  push?: PushMessage;
}

export interface NotifyOutcome {
  /**
   * "ok": delivered; "failed": a retryable error (network, 429), try again later;
   * "undeliverable": no channel can reach the account (no login, blocked, no subscription).
   */
  status: "ok" | "failed" | "undeliverable";
  channel?: "telegram" | "push";
  /** A Telegram message was attempted, so the caller can pace its sends under Telegram's limits. */
  telegramAttempted: boolean;
}

/** The push side of an account's notification, shared by every type (and by tests). */
export interface NotifyDeps {
  api: Api;
  services: Services;
  /** Undefined when Web Push is not configured. */
  push?: PushSender;
}

/**
 * Delivers `message` to the account: Telegram first if it has a login and `telegram` is given,
 * then every Web Push subscription if push is configured. A subscription the push service says
 * ended (404/410) is forgotten. Deliberately does not schedule a retry; the caller decides
 * whether "failed" means mark the warning given or leave it due.
 */
export async function notifyAccount(deps: NotifyDeps, accountId: string, message: AccountNotification): Promise<NotifyOutcome> {
  const { api, services, push } = deps;
  const telegram = services.identities.contacts(accountId).find((c) => c.platform === "telegram");
  let telegramTransient = false;
  let telegramAttempted = false;

  if (telegram && message.telegram) {
    telegramAttempted = true;
    try {
      await api.sendMessage(Number(telegram.address), message.telegram, { parse_mode: "HTML" });
      return { status: "ok", channel: "telegram", telegramAttempted };
    } catch (err) {
      // 403: blocked the bot / deactivated; 400: chat not found. Anything else may work next time.
      if (!(err instanceof GrammyError && (err.error_code === 403 || err.error_code === 400))) telegramTransient = true;
    }
  }

  const pushed = push && message.push ? await pushToAccount(services, push, accountId, message.push) : "none";
  if (pushed === "ok") return { status: "ok", channel: "push", telegramAttempted };
  if (pushed === "failed" || telegramTransient) return { status: "failed", telegramAttempted };
  return { status: "undeliverable", telegramAttempted };
}

/** Sends to every subscription of the account; forgets the ones the push service says ended. */
export async function pushToAccount(
  services: Services,
  push: PushSender,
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
