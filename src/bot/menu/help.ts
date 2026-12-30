// Help: the general text, the questions and the privacy text.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { fmt } from "../../lib/format.ts";
import { S } from "../../strings.ts";
import { changelogText, contactExtras, privacyPages, privacySummaryHtml } from "../context.ts";
import { back, btn, type View } from "../ui.ts";
import { type Handler, header } from "./shared.ts";

/** What's new: a few of the newest posts, short enough to read in a chat. */
const CHANGELOG_MAX = 1800;
/** A privacy text page, header included: what one Telegram message shows (clip's limit). */
const PRIVACY_PAGE_MAX = 4000;

const textNode = (title: string, text: string, parent: string, more?: string): View => ({
  text: header(title) + text,
  keyboard: [back(parent)],
  more,
});

export const HELP_NODES: Record<string, Handler> = {
  // Help
  h: () => ({
    text: header(S.help.title) + S.help.on_select,
    keyboard: [
      [btn(S.help.general.button, "hg"), btn(S.help.faq.button, "hf"), btn(S.help.privacy.button, "hp")],
      [btn(S.changelog.button, "hu")],
      back("s"),
    ],
  }),
  hg: () => textNode(S.help.general.title, S.help.general.text, "h"),
  // With the website on, a summary and a link to the whole text on /privacy; without it, the
  // whole text in pages (hp:<page>), so it never has to fit in one message.
  hp: (ctx, arg) => {
    const { config } = ctx.kili;
    if (config.web.enabled) return textNode(S.help.privacy.title, privacySummaryHtml(config), "h");
    const top = header(S.help.privacy.title);
    const pages = privacyPages(config, PRIVACY_PAGE_MAX - top.length);
    const page = Math.min(Math.max(Number.parseInt(arg ?? "0", 10) || 0, 0), pages.length - 1);
    const turn = [
      ...(page > 0 ? [btn(S.help.privacy.prev, `hp:${page - 1}`)] : []),
      ...(page < pages.length - 1 ? [btn(S.help.privacy.next, `hp:${page + 1}`)] : []),
    ];
    return { text: top + pages[page]!, keyboard: [...(turn.length ? [turn] : []), back("h")] };
  },
  hu: (ctx) => textNode(S.changelog.title, changelogText(ctx.kili.config, CHANGELOG_MAX), "h"),
  hf: () => ({
    text: header(S.help.faq.title) + S.help.faq.on_select,
    keyboard: [
      [btn(S.help.faq.juominen.button, "hfj"), btn(S.help.faq.ryhmat.button, "hfr"), btn(S.help.faq.koodi.button, "hfk")],
      back("h"),
    ],
  }),
  hfj: (ctx) => textNode(S.help.faq.juominen.title, S.help.faq.juominen.text + S.help.faq.juominen.bot + (ctx.kili.config.web.enabled ? S.help.faq.juominen.web : ""), "hf"),
  hfr: (ctx) =>
    textNode(S.help.faq.ryhmat.title, S.help.faq.ryhmat.text + (ctx.kili.config.web.enabled ? S.help.faq.ryhmat.web : ""), "hf"),
  hfk: (ctx) => textNode(S.help.faq.koodi.title, fmt(S.help.faq.koodi.text, contactExtras(ctx.kili.config)), "hf"),
};
