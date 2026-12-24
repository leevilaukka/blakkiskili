// Once a year the bot tells each Telegram group that its year review is ready (lib/groupyear.ts),
// a few hours after the personal ones' announcement. One silent message with a link and no numbers,
// only to groups that have a review, and never to one that turned these off with the button under
// it. This is the only message the bot sends a group unasked: product news stays private.
//
// Discord servers get none (the bot knows the server, not a channel to write in), nor web groups
// (they have no chat).

import { GrammyError, type Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { DEFAULT_LOCALE, withLocale } from "../i18n.ts";
import { fmt } from "../lib/format.ts";
import { describeError } from "../lib/redact.ts";
import { local } from "../lib/yearreview.ts";
import type { Services } from "../services/index.ts";
import { S } from "../strings.ts";
import type { BotContext } from "./context.ts";

/** Callback data of the toggle: "gp:off" or "gp:on". */
export const CB_GROUP_POSTS = "gp:";
const SEND_INTERVAL_MS = 50;
/** 1 January from this hour (the announcement goes out at 11), and on the days after if something was down. */
const FIRST_HOUR = 15;
const HOURS = { from: 12, until: 21 };
const LAST_DAY = 3;

/** The year to post about now; null outside the hours above (TIME_ZONE's). */
export function postYear(now: number): number | null {
  const t = local(now);
  if (t.m !== 1 || t.d > LAST_DAY || t.h >= HOURS.until) return null;
  return t.h >= (t.d === 1 ? FIRST_HOUR : HOURS.from) ? t.y - 1 : null;
}

export interface GroupYearPostDeps {
  api: Api;
  services: Services;
  /** A Mini App link for a page of the site, null where there is none. */
  appLink: (path: string) => string | null;
  /** WEB_ORIGIN, for the link without a Mini App. */
  webOrigin: string;
}

const toggle = (off: boolean): InlineKeyboardButton[] => [
  off ? { text: S.group_year.on, callback_data: `${CB_GROUP_POSTS}on` } : { text: S.group_year.off, callback_data: `${CB_GROUP_POSTS}off` },
];

export async function runGroupYearPosts(deps: GroupYearPostDeps, sleep: (ms: number) => Promise<unknown> = Bun.sleep) {
  const { api, services } = deps;
  const result = { sent: 0, undeliverable: 0, failed: 0 };
  const year = postYear(services.deps.now());
  if (year === null) return result;

  for (const { groupId, chatId } of services.groups.yearPostsDue(year)) {
    // Marked first: if the bot stops in between, a group rather misses its post than gets it twice.
    const before = services.groups.markYearPost(groupId, year);
    const path = `/groups/${groupId}/year`;
    // Everyone in the group reads it, so it is Finnish like the bot's other messages there.
    const { text, keyboard } = withLocale(DEFAULT_LOCALE, () => ({
      text: fmt(S.group_year.text, { year }),
      keyboard: [[{ text: S.group_year.open, url: deps.appLink(path) ?? `${deps.webOrigin}${path}` }], toggle(false)],
    }));
    try {
      await api.sendMessage(chatId, text, { parse_mode: "HTML", disable_notification: true, reply_markup: { inline_keyboard: keyboard } });
      result.sent += 1;
    } catch (e) {
      // 403: removed from the group; 400: no such chat any more, or not allowed to write there.
      if (e instanceof GrammyError && (e.error_code === 403 || e.error_code === 400)) result.undeliverable += 1;
      else {
        // Telegram is down or says to slow down: this one and the rest on the next run.
        services.groups.markYearPost(groupId, before);
        result.failed += 1;
        console.error("Could not send a group's year post:", describeError(e));
        break;
      }
    }
    await sleep(SEND_INTERVAL_MS);
  }
  return result;
}

/** The button under the post: anyone in the group turns these off, or on again. */
export async function handleGroupPosts(ctx: BotContext, arg: string) {
  if (!ctx.chat || ctx.chat.type === "private" || (arg !== "on" && arg !== "off")) return;
  const { groups, deps } = ctx.kili.services;
  groups.setPosts(deps.crypto.groupKey(ctx.chat.id), arg === "on");
  const link = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard[0];
  // "message is not modified" when two people press at once
  await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [...(link ? [link] : []), toggle(arg === "off")] } }).catch(() => {});
}
