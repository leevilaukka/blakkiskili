// A group's permilles or standard drinks as text: /promillet and /annokset in a group, and the menu's
// Ryhmät. Its own file because both commands.ts and menu.ts use it, and commands.ts imports menu.ts.

import { fmt, num, raw } from "../lib/format.ts";
import { S } from "../strings.ts";
import type { MenuCtx } from "./context.ts";

/** A group's /promillet or /annokset listing. */
export function groupListingText(ctx: MenuCtx, groupId: string, title: string, kind: "permilles" | "standardDrinks"): string {
  const statuses = ctx.kili.services.groups
    .statusesOf(groupId)
    .filter((s) => s[kind] > 0)
    .sort((a, b) => b[kind] - a[kind]);
  const item = kind === "permilles" ? S.commands.promillet_item : S.commands.annokset_item;
  const list = statuses
    .map((s) =>
      fmt(item, {
        name: s.name,
        permilles: num(s.permilles),
        standard_drinks: num(s.standardDrinks),
        std12h: num(s.std12h),
        std24h: num(s.std24h),
      }),
    )
    .join("\n");
  const template = kind === "permilles" ? S.commands.promillet_group : S.commands.annokset_group;
  return fmt(template, { chat_title: title, list: raw(list || S.commands.nobody) });
}
