// Tilastoja: how much has been drunk.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { drinkList, fmt, num, raw } from "../../lib/format.ts";
import { DAY_MS, STANDARD_DRINK_GRAMS } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import { S } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { back, btn, type View } from "../ui.ts";
import { type Handler, header, kcalText, unknownEnergy, withProfile } from "./shared.ts";

export function consumptionView(ctx: MenuCtx, profile: Profile, days?: number): View {
  const c = ctx.kili.services.drinks.consumption(profile.id, days);
  const std = c.grams / STANDARD_DRINK_GRAMS;
  const text =
    fmt(S.tilastoja.kulutus.text, {
      day_count: c.dayCount,
      grams: num(c.grams, 1),
      standard_drinks: num(std, 1),
      avg: num(std / c.dayCount, 1),
    }) +
    (c.energy.kcal > 0
      ? fmt(S.tilastoja.kulutus.energy, { kcal: kcalText(c.energy.kcal), unknown: unknownEnergy(c.energy) })
      : "") +
    S.tilastoja.kulutus.hint;
  const d = (n: number) => btn(S.tilastoja.kulutus.days(n), `tk:${n}`);
  return {
    text: header(S.tilastoja.title) + text,
    keyboard: [[d(7), d(14)], [d(30), d(60)], back("t")],
  };
}

export const STATS_NODES: Record<string, Handler> = {
  // Tilastoja
  t: withProfile(() => ({
    text: header(S.tilastoja.title) + S.tilastoja.on_select,
    keyboard: [[btn(S.tilastoja.kulutus.button, "tk"), btn(S.tilastoja.otinko.button, "to")], back("s")],
  })),
  tk: withProfile((ctx, p, arg) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "consumptionDays" });
    const days = arg ? Number(arg) : undefined;
    return consumptionView(ctx, p, days && days > 0 ? days : undefined);
  }),
  to: withProfile((ctx, p) => {
    const list = ctx.kili.services.drinks.since(p.id, ctx.kili.services.deps.now() - 3 * DAY_MS);
    return {
      text: header(S.tilastoja.title) + fmt(S.tilastoja.otinko.text, { list: raw(drinkList(list, true)) }),
      keyboard: [back("t")],
    };
  }),
};
