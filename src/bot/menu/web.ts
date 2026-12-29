// Web: the site, and the web groups' permilles without going there.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { MINI_APP_PATH } from "../../server/static.ts";
import type { Profile } from "../../services/accounts.ts";
import { S } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { groupListingText } from "../grouplisting.ts";
import { back, btn, type View } from "../ui.ts";
import type { InlineKeyboardButton } from "grammy/types";
import { type Handler, header, startView, withProfile } from "./shared.ts";

/** Web: the site, and the web groups' permilles without going there. */
function webView(ctx: MenuCtx): View {
  const { origin } = ctx.kili.config.web;
  // Telegram (private chats) opens the site as the Mini App, signed in; elsewhere it is a link.
  // Telegram refuses buttons to a development site's plain http.
  const open: InlineKeyboardButton[] = !origin.startsWith("https://")
    ? []
    : [ctx.kili.platform.miniApp ? { text: S.verkko.open, web_app: { url: `${origin}${MINI_APP_PATH}` } } : { text: S.verkko.open, url: origin }];
  return { text: header(S.verkko.title) + S.verkko.on_select, keyboard: [[...open, btn(S.ryhmat.button, "g")], back("s")] };
}

/**
 * The account's web groups. Only these: a Telegram or Discord group has its listings in the chat,
 * and who still belongs there is the platform's to say.
 */
const webGroups = (ctx: MenuCtx, p: Profile) => ctx.kili.services.groups.listFor(p.id).filter((g) => g.kind === "web");

/** Ryhmät: a button per web group (by the first 16 hex characters of its id, as anonymityView), or the only one at once. */
function groupsView(ctx: MenuCtx, p: Profile, ref?: string): View {
  const groups = webGroups(ctx, p);
  // A press only ever matches the person's own groups; a button of one they have left shows what remains.
  const group = groups.length === 1 ? groups[0] : ref && /^[0-9a-f]{16}$/.test(ref) ? groups.find((g) => g.id.startsWith(ref)) : undefined;
  const unnamed = S.asetukset.nimettomyys.unnamed;
  if (!group) {
    return {
      text: header(S.ryhmat.title) + (groups.length ? S.ryhmat.on_select : S.ryhmat.none),
      // Button labels are plain text, not HTML.
      keyboard: [...groups.map((g) => [btn(g.name ?? unnamed, `g:${g.id.slice(0, 16)}`)]), back("w")],
    };
  }
  const path = `/groups/${group.id}`;
  // The Mini App in Telegram, signed in; Telegram refuses buttons to a development site's plain http.
  const url = ctx.kili.platform.appLink(path) ?? `${ctx.kili.config.web.origin}${path}`;
  return {
    text: header(S.ryhmat.title) + groupListingText(ctx, group.id, group.name ?? unnamed, "permilles"),
    keyboard: [...(url.startsWith("https://") ? [[{ text: S.links.open_group, url }]] : []), back(groups.length === 1 ? "w" : "g")],
  };
}

export const WEB_NODES: Record<string, Handler> = {
  // Web, and the web groups under it (not in the start view: the user's choice, 2026-12-25)
  w: withProfile((ctx) => (ctx.kili.config.web.enabled ? webView(ctx) : startView(ctx))),
  g: withProfile((ctx, p, arg) => (ctx.kili.config.web.enabled ? groupsView(ctx, p, arg) : startView(ctx))),
};
