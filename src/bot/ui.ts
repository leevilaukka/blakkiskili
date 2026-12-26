import { InputFile } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import type { BotContext, MenuCtx } from "./context.ts";
import { startParam } from "../../shared/startapp.ts";
import { escapeAttribute, escapeHtml, fmt, raw } from "../lib/format.ts";
import { MINUTE_MS } from "../lib/units.ts";
import { MINI_APP_PATH } from "../server/static.ts";
import { EXPORTS_PER_HOUR } from "../services/exports.ts";
import type { Profile } from "../services/accounts.ts";
import { LOGIN_LINK_TTL_MS } from "../services/websessions.ts";
import { S } from "../strings.ts";

export interface View {
  text: string;
  keyboard: InlineKeyboardButton[][];
  /** Ends the text when it had to be clipped (e.g. where the whole text can be read). */
  more?: string;
  /** A picture's URL (a product photo): Discord shows it in the embed's corner, Telegram doesn't use it. */
  thumbnail?: string;
}

export const CB_MENU = "m:";

export const btn = (text: string, node: string): InlineKeyboardButton => ({
  text,
  callback_data: CB_MENU + node,
});
export const back = (node: string) => [btn(S.back, node)];

const MAX_LEN = 4000; // Telegram limit is 4096 characters

/** Cuts overly long texts (e.g. a big drink list) at a line boundary, ending with `more` if given. */
export function clip(text: string, more?: string): string {
  if (text.length <= MAX_LEN) return text;
  const tail = more ? `\n\n${more}` : "";
  const room = MAX_LEN - 2 - tail.length;
  const cut = text.lastIndexOf("\n", room);
  return text.slice(0, cut > 0 ? cut : room) + "\n…" + tail;
}

export function sendHtml(ctx: BotContext, text: string, keyboard?: InlineKeyboardButton[][], more?: string) {
  return ctx.reply(clip(text, more), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard && keyboard.length > 0 ? { inline_keyboard: keyboard } : undefined,
  });
}

export const sendView = (ctx: BotContext, view: View) => sendHtml(ctx, view.text, view.keyboard, view.more);

/** Replaces the menu message in place; falls back to a new message if it can't be edited. */
export async function editView(ctx: BotContext, view: View) {
  try {
    await ctx.editMessageText(clip(view.text, view.more), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: view.keyboard },
    });
  } catch (err) {
    const description = (err as { description?: string }).description ?? "";
    if (description.includes("message is not modified")) return;
    await sendView(ctx, view);
  }
}

// Telegram drops links to localhost (and other plain-http hosts) from HTML, which leaves only the
// link text. For those (development) show the URL itself, to copy into a browser.
export const webLink = (url: string, text: string) =>
  url.startsWith("https://") ? raw(`<a href="${escapeAttribute(url)}">${escapeHtml(text)}</a>`) : raw(`<code>${escapeHtml(url)}</code>`);

/** The answer to someone who has downloaded their data several times within the hour. */
export const tooManyExportsText = () => fmt(S.commands.data_too_many, { max: EXPORTS_PER_HOUR });

/**
 * The answer to /tiedot ("all") and /data ("csv") on both bots with the website on: a file would
 * stay in the chat for whoever gets into it later, so this is a way to the site's downloads. A
 * sign-in link as /web's, for any browser, and on Telegram a button that opens the same place in
 * the app, which saves the file on the device.
 */
export function exportLinkView(ctx: MenuCtx, p: Profile, what: "all" | "csv"): View {
  const { services, config, identityId } = ctx.kili;
  const { origin } = config.web;
  const to = startParam("/settings#tietosi")!;
  const { token } = services.webSessions.createLoginLink(p.id, identityId);
  const link = webLink(`${origin}/login#t=${token}&to=${to}`, S.links.open_data);
  // Telegram refuses buttons to a development site's plain http.
  const app = ctx.kili.platform.miniApp && origin.startsWith("https://");
  const where = raw(what === "all" ? S.commands.data_link_all : S.commands.data_link_csv);
  return {
    text: fmt(S.commands.data_link, { link, where, minutes: LOGIN_LINK_TTL_MS / MINUTE_MS }),
    keyboard: app ? [[{ text: S.commands.data_link_app, web_app: { url: `${origin}${MINI_APP_PATH}?tgWebAppStartParam=${to}` } }]] : [],
  };
}

async function sendExportLink(ctx: BotContext, what: "all" | "csv"): Promise<boolean> {
  const { profile } = ctx.kili;
  await (profile ? sendView(ctx, exportLinkView(ctx, profile, what)) : sendHtml(ctx, S.commands.data_none));
  return !!profile;
}

/** /data: the user's data as CSV files in a zip (private chat only): a link to it, or without the website the file. */
export async function sendExport(ctx: BotContext, telegramUserId: number): Promise<boolean> {
  const { profile, services, config } = ctx.kili;
  if (config.web.enabled) return sendExportLink(ctx, "csv");
  const archive = profile ? await services.exports.csvZip(profile.id, telegramUserId) : null;
  if (archive === "too_many") {
    await sendHtml(ctx, tooManyExportsText());
    return false;
  }
  if (!archive) {
    await sendHtml(ctx, S.commands.data_none);
    return false;
  }
  await sendHtml(ctx, S.commands.data_reply);
  await ctx.replyWithDocument(new InputFile(archive.data, archive.filename));
  return true;
}

/** /tiedot: the complete personal-data export, independent of the legacy /data format; a link or the file, as /data. */
export async function sendGdprExport(ctx: BotContext): Promise<boolean> {
  const { profile, services, config } = ctx.kili;
  if (config.web.enabled) return sendExportLink(ctx, "all");
  const archive = profile ? await services.exports.gdprZip(profile.id) : null;
  if (archive === "too_many") {
    await sendHtml(ctx, tooManyExportsText());
    return false;
  }
  if (!archive) {
    await sendHtml(ctx, S.commands.data_none);
    return false;
  }
  await sendHtml(ctx, S.commands.gdpr_reply);
  await ctx.replyWithDocument(new InputFile(archive, "blakkiskili-tiedot.zip"));
  return true;
}
