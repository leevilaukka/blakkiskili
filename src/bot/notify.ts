// Sends one notification to one account, on whichever channel can reach it. Telegram comes first
// (a private message), then a Discord DM, then Web Push for accounts without either or whose bots
// can't reach them. New notification types call notifyAccount instead of reimplementing the fallbacks.

import { GrammyError, type Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import type { Services } from "../services/index.ts";
import type { PushMessage, PushSender } from "../server/webpush.ts";
import type { DiscordApi } from "../discord/api.ts";
import { dmAccount } from "../discord/notify.ts";

/** What can be sent to one account: a Telegram HTML message and/or a Web Push notification. */
export interface AccountNotification {
  telegram?: string;
  /** Buttons under the Telegram message and the Discord DM. */
  keyboard?: InlineKeyboardButton[][];
  /** Telegram's own buttons where they differ (Mini App links); defaults to `keyboard`. */
  telegramKeyboard?: InlineKeyboardButton[][];
  push?: PushMessage;
}

export interface NotifyOutcome {
  /**
   * "ok": delivered; "failed": a retryable error (network, 429), try again later;
   * "undeliverable": no channel can reach the account (no login, blocked, no subscription).
   */
  status: "ok" | "failed" | "undeliverable";
  channel?: "telegram" | "discord" | "push";
  /** A Telegram message was attempted, so the caller can pace its sends under Telegram's limits. */
  telegramAttempted: boolean;
}

/** The push side of an account's notification, shared by every type (and by tests). */
export interface NotifyDeps {
  api: Api;
  services: Services;
  /** Undefined when Web Push is not configured. */
  push?: PushSender;
  /** Undefined when the Discord bot is not configured. */
  discord?: DiscordApi;
  /** A Mini App link for a page of the site (Telegram's startapp), null where there is none. */
  appLink?: (path: string) => string | null;
  /** The website's origin (WEB_ORIGIN), to tell an announcement's links to it from others. */
  webOrigin?: string;
}

/**
 * Delivers `message` to the account: Telegram first if it has a login and `telegram` is given,
 * then a Discord DM (the same text), then every Web Push subscription if push is configured. A subscription the push service says
 * ended (404/410) is forgotten. Deliberately does not schedule a retry; the caller decides
 * whether "failed" means mark the warning given or leave it due.
 */
export async function notifyAccount(deps: NotifyDeps, accountId: string, message: AccountNotification): Promise<NotifyOutcome> {
  const { api, services, push, discord } = deps;
  const telegram = services.identities.contacts(accountId).find((c) => c.platform === "telegram");
  let transient = false;
  let telegramAttempted = false;

  if (telegram && message.telegram) {
    telegramAttempted = true;
    const keyboard = message.telegramKeyboard ?? message.keyboard;
    try {
      await api.sendMessage(Number(telegram.address), message.telegram, {
        parse_mode: "HTML",
        ...(keyboard?.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      });
      return { status: "ok", channel: "telegram", telegramAttempted };
    } catch (err) {
      // 403: blocked the bot / deactivated; 400: chat not found. Anything else may work next time.
      if (!(err instanceof GrammyError && (err.error_code === 403 || err.error_code === 400))) transient = true;
    }
  }

  // Discord gets the same text (converted to markdown); closed DMs are like a blocked bot.
  if (discord && message.telegram) {
    const dm = await dmAccount(discord, services, accountId, message.telegram, message.keyboard);
    if (dm === "ok") return { status: "ok", channel: "discord", telegramAttempted };
    if (dm === "failed") transient = true;
  }

  const pushed = push && message.push ? await pushToAccount(services, push, accountId, message.push) : "none";
  if (pushed === "ok") return { status: "ok", channel: "push", telegramAttempted };
  if (pushed === "failed" || transient) return { status: "failed", telegramAttempted };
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
