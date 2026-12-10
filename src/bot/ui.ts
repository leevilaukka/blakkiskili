import { InputFile } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import type { BotContext } from "./context.ts";
import { S } from "../strings.ts";
import { zip } from "../lib/zip.ts";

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

/** /data: sends the user's data as CSV files (private chat only). */
export async function sendExport(ctx: BotContext, telegramUserId: number): Promise<boolean> {
  const { profile, services } = ctx.kili;
  const files = profile ? services.accounts.exportCsv(profile.id, telegramUserId) : null;
  if (!files) {
    await sendHtml(ctx, S.commands.data_none);
    return false;
  }
  await sendHtml(ctx, S.commands.data_reply);
  for (const f of files) {
    await ctx.replyWithDocument(new InputFile(new TextEncoder().encode(f.csv), f.filename));
  }
  return true;
}

/** /tiedot: sends a complete personal-data export independent of the legacy /data format. */
export async function sendGdprExport(ctx: BotContext): Promise<boolean> {
  const { profile, services } = ctx.kili;
  const file = profile ? services.accounts.exportGdpr(profile.id) : null;
  if (!file) {
    await sendHtml(ctx, S.commands.data_none);
    return false;
  }
  await sendHtml(ctx, S.commands.gdpr_reply);
  const archive = zip([{ name: file.filename, data: file.json }], services.deps.now());
  await ctx.replyWithDocument(new InputFile(archive, "blakkiskili-tiedot.zip"));
  return true;
}
