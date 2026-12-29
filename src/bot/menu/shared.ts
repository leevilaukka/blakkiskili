// What the menu's areas have in common: the start view, the texts of the current estimate, and the
// products' names and buttons.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { currentLocale, INTL_LOCALES } from "../../i18n.ts";
import { drinkList, fmt, hoursMinutes, num, raw } from "../../lib/format.ts";
import { type CatalogDrink, customCatalogDrink, eanOfCustomDrinkId, type Serving } from "../../lib/servings.ts";
import { HOUR_MS, roundTo, STANDARD_DRINK_GRAMS } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import type { Energy } from "../../services/drinks.ts";
import { randomDrinkResponse, S } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { btn, type View } from "../ui.ts";

export type Handler = (ctx: MenuCtx, arg: string | undefined) => View | Promise<View>;

export function header(title: string, profile?: Profile | null, ctx?: MenuCtx): string {
  let h = fmt(S.header, { title });
  if (profile && ctx) {
    const e = ctx.kili.services.drinks.ebacFor(profile);
    h += fmt(S.header_permilles, { permilles: num(e.permilles), permilles30Min: num(e.permilles30Min) });
  }
  return h;
}

/** "1 450" ("1,450" in English): rounded to 10 kcal, since it's an estimate. */
export const kcalText = (kcal: number) => (Math.round(kcal / 10) * 10).toLocaleString(INTL_LOCALES[currentLocale()]);

/** S.energy.unknown when some drinks have no energy data. */
export const unknownEnergy = (e: Energy) => raw(e.unknown > 0 ? fmt(S.energy.unknown, { count: e.unknown }) : "");

/** "Tämän illan juomissa on noin 640 kcal." for the ongoing session, or "" (none, or no data). */
export function sessionEnergyText(ctx: MenuCtx, profile: Profile): string {
  const e = ctx.kili.services.drinks.sessionEnergy(profile.id);
  if (!e || e.kcal <= 0) return "";
  return fmt(S.energy.session, { kcal: kcalText(e.kcal), unknown: unknownEnergy(e) });
}

/** The "drink saved" confirmation, with the evening's energy. */
export function drankText(ctx: MenuCtx, profile: Profile, description: string): string {
  const energy = sessionEnergyText(ctx, profile);
  return fmt(S.juo.on_drink, {
    drink_response: randomDrinkResponse(),
    drink: description,
    energy: raw(energy ? "\n" + energy : ""),
  });
}

export function shortPermilles(ctx: MenuCtx, profile: Profile): string {
  const e = ctx.kili.services.drinks.ebacFor(profile);
  return fmt(S.short_permilles, { permilles: num(e.permilles), permilles30Min: num(e.permilles30Min) });
}

export function startView(ctx: MenuCtx, notice = ""): View {
  const p = ctx.kili.profile;
  const prefix = notice ? notice + "\n\n" : "";
  if (!p) {
    return {
      text: header(S.start.title) + prefix + S.start.on_select_nonuser,
      keyboard: [
        [btn(S.register.button, "r"), btn(S.import.button, "i")],
        [btn(S.help.button, "h"), btn(S.language.button, "kl")],
      ],
    };
  }
  const { drinks } = ctx.kili.services;
  const e = drinks.ebacFor(p);
  const recent = drinks.since(p.id, ctx.kili.services.deps.now() - 3 * HOUR_MS);
  const hm = hoursMinutes(e.burnHours);
  const energy = sessionEnergyText(ctx, p);
  return {
    text:
      header(S.start.title, p, ctx) +
      prefix +
      fmt(S.start.on_select, {
        grams: roundTo(e.grams, 0),
        standard_drinks: num(e.grams / STANDARD_DRINK_GRAMS),
        hours: hm.hours,
        minutes: hm.minutes,
        energy: raw(energy ? " " + energy : ""),
        drink_list: raw(recent.length ? fmt(S.start.drinks3h, { list: raw(drinkList(recent)) }) : ""),
      }),
    keyboard: [
      [btn(S.juo.button, "j"), btn(S.tilastoja.button, "t")],
      [
        btn(S.asetukset.button, "a"),
        btn(S.help.button, "h"),
        ...(ctx.kili.config.web.enabled ? [btn(S.verkko.button, "w")] : []),
      ],
    ],
  };
}

/** "0.9 annosta": a serving's standard drinks. */
export const standardDrinksText = (s: Serving) => fmt(S.standard_drinks, { n: s.standardDrinks.toFixed(1) });

export const servingButtonText = (s: Serving) =>
  [s.label, standardDrinksText(s), s.kcal === null ? null : `${s.kcal} kcal`].filter(Boolean).join(" · ");

/** A drink by id: an Alko product from the catalogue, or a user-added barcode product ("e<ean>"). */
export function findDrink(ctx: MenuCtx, id: string): CatalogDrink | undefined {
  const ean = eanOfCustomDrinkId(id);
  if (!ean) return ctx.kili.services.products.get(id);
  const custom = ctx.kili.services.customProducts.get(ean);
  return custom ? customCatalogDrink(custom) : undefined;
}

/** Where a shared view runs, for the anonymous usage counters. */
export const surfaceOf = (ctx: MenuCtx): "telegram" | "discord" => (ctx.kili.platform.ref?.platform === "discord" ? "discord" : "telegram");

export const withProfile =
  (h: (ctx: MenuCtx, p: Profile, arg: string | undefined) => View | Promise<View>): Handler =>
  (ctx, arg) => {
    const p = ctx.kili.profile;
    return p ? h(ctx, p, arg) : startView(ctx, S.user404);
  };
