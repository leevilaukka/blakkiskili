// Juo: logging a drink, the ready drinks, favourites, mixed drinks, one's own and late ones, and
// taking the latest back.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { currentLocale, LOCALES } from "../../i18n.ts";
import { CATALOG, type DrinkCategory, findPreset, presetName } from "../../lib/catalog.ts";
import { dateTime, drinkList, fmt, num, raw } from "../../lib/format.ts";
import { cl } from "../../lib/servings.ts";
import { alcoholMgFromClPercent, HOUR_MS, STANDARD_DRINK_GRAMS } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import { MAX_FAVORITES } from "../../services/favorites.ts";
import { randomDrinkResponse, S, STRINGS } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { back, btn, type View } from "../ui.ts";
import type { InlineKeyboardButton } from "grammy/types";
import { drankText, findDrink, type Handler, header, servingButtonText, shortPermilles, withProfile } from "./shared.ts";

export function juoView(ctx: MenuCtx, profile: Profile, body: string = S.juo.on_select): View {
  const { drinks } = ctx.kili.services;
  const lastHour = drinks.since(profile.id, ctx.kili.services.deps.now() - HOUR_MS);
  // Late entries are stored under the name of the language they were made in.
  const latest = drinks.recentUnique(profile.id, 2, LOCALES.map((l) => STRINGS[l].juo.late.drink_name));
  const favorites = ctx.kili.services.favorites.list(profile.id);
  const hasMixes = ctx.kili.services.mixes.list(profile.id).length > 0;
  const cat = (c: DrinkCategory["id"]) => btn(S.juo[c].button, `jc:${c}`);
  return {
    text:
      header(S.juo.title, profile, ctx) +
      (lastHour.length ? fmt(S.juo.drinks1h, { list: raw(drinkList(lastHour)) }) : "") +
      body,
    keyboard: [
      ...(ctx.kili.services.products.ready ? [[searchButton(ctx)]] : []),
      [cat("miedot"), cat("viinit"), cat("shotit")],
      [btn(S.juo.oma.button, "jo"), btn(S.juo.late.button, "jk"), btn(S.juo.undo.button, "ju")],
      [btn(S.juo.favorites.button, "jf"), ...(hasMixes ? [btn(S.juo.mixes.button, "jm")] : [])],
      ...favorites.map((f) => [btn(f.description, `jfl:${f.id}`)]),
      ...latest.filter((d) => !favorites.some((f) => f.description === d.description && f.alcoholMg === d.alcoholMg)).map((d) => [btn(d.description, `jl:${d.id}`)]),
      back("s"),
    ],
  };
}

/**
 * With inline mode enabled in BotFather, the button opens as-you-type search in the message
 * field ("@bot karhu"); otherwise it starts the typed search in the menu.
 */
function searchButton(ctx: MenuCtx): InlineKeyboardButton {
  return ctx.kili.platform.inlineSearch
    ? { text: S.search.button, switch_inline_query_current_chat: "" }
    : btn(S.search.button, "jh");
}

/** The favourites: tap to log, 🗑 to remove, and pin the latest drink. */
export function favoritesView(ctx: MenuCtx, profile: Profile, notice = ""): View {
  const list = ctx.kili.services.favorites.list(profile.id);
  return {
    text:
      header(S.juo.favorites.title, profile, ctx) +
      (notice ? notice + "\n\n" : "") +
      fmt(S.juo.favorites.on_select, { max: MAX_FAVORITES }) +
      (list.length ? "" : "\n\n" + S.juo.favorites.empty),
    keyboard: [
      ...list.map((f) => [btn(f.description, `jfv:${f.id}`)]),
      [btn(S.juo.favorites.add_button, "jfa")],
      back("j"),
    ],
  };
}

/** One favourite: log it as saved, pick another amount of the same product, or remove it. */
export function favoriteView(ctx: MenuCtx, profile: Profile, id: number): View {
  const fav = ctx.kili.services.favorites.get(profile.id, id);
  if (!fav) return favoritesView(ctx, profile, S.juo.favorites.gone);
  const drink = fav.productId ? findDrink(ctx, fav.productId) : undefined;
  return {
    text: header(S.juo.favorites.title, profile, ctx) + fmt(S.juo.favorites.detail, { name: fav.description }),
    keyboard: [
      [btn(`${S.juo.favorites.log_button} · ${fav.description}`, `jfl:${fav.id}`)],
      ...(drink
        ? [
            ...drink.servings.map((sv) => [btn(servingButtonText(sv), `ps:${drink.id}:${sv.key}`)]),
            [btn(S.search.custom_button, `pc:${drink.id}`)],
          ]
        : []),
      [btn(S.juo.favorites.remove_button, `jfr:${fav.id}`)],
      back("jf"),
    ],
  };
}

/** Mixed drinks (lib/mix.ts), made on the website: tap to log. */
export function mixesView(ctx: MenuCtx, profile: Profile, notice = ""): View {
  const list = ctx.kili.services.mixes.list(profile.id);
  return {
    text: header(S.juo.mixes.title, profile, ctx) + (notice ? notice + "\n\n" : "") + S.juo.mixes.on_select,
    keyboard: [
      ...list.map((m) => [btn(`${m.name} · ${fmt(S.standard_drinks, { n: (m.alcoholMg / 1000 / STANDARD_DRINK_GRAMS).toFixed(1) })}`, `jml:${m.id}`)]),
      back("j"),
    ],
  };
}

export function drankView(ctx: MenuCtx, profile: Profile, drinkName: string): View {
  return juoView(ctx, profile, drankText(ctx, profile, drinkName));
}

function categoryView(category: DrinkCategory): View {
  const buttons = category.presets.map((p) => btn(presetName(p, currentLocale()), `d:${p.id}`));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return {
    text: header(S.juo[category.id].title) + S.juo[category.id].on_select,
    keyboard: [...rows, back("j")],
  };
}

export function customDrinkView(body: string = fmt(S.juo.oma.on_select, { help: raw(S.juo.oma.help) })): View {
  return { text: header(S.juo.oma.title) + body, keyboard: [back("j")] };
}

export function lateView(body: string, canSave = false): View {
  return {
    text: header(S.juo.late.title) + body,
    keyboard: [...(canSave ? [[btn(S.juo.late.save, "jks")]] : []), back("j")],
  };
}

export const DRINK_NODES: Record<string, Handler> = {
  // Juo
  j: withProfile((ctx, p) => juoView(ctx, p)),
  jc: withProfile((ctx, p, arg) => {
    const c = CATALOG.find((x) => x.id === arg);
    return c ? categoryView(c) : juoView(ctx, p);
  }),
  d: withProfile((ctx, p, arg) => {
    const preset = findPreset(arg ?? "");
    if (!preset) return juoView(ctx, p);
    const name = presetName(preset, currentLocale());
    ctx.kili.services.drinks.add(p.id, preset.mg, name, { kcal: preset.kcal });
    return drankView(ctx, p, name);
  }),
  jl: withProfile((ctx, p, arg) => {
    const source = ctx.kili.services.drinks.get(p.id, Number(arg));
    if (!source) return juoView(ctx, p);
    ctx.kili.services.drinks.add(p.id, source.alcoholMg, source.description, { productId: source.productId, kcal: source.kcal });
    return drankView(ctx, p, source.description);
  }),
  jf: withProfile((ctx, p) => favoritesView(ctx, p)),
  jfv: withProfile((ctx, p, arg) => favoriteView(ctx, p, Number(arg))),
  jfl: withProfile((ctx, p, arg) => {
    const fav = ctx.kili.services.favorites.get(p.id, Number(arg));
    if (!fav) return juoView(ctx, p, S.juo.favorites.gone);
    ctx.kili.services.drinks.add(p.id, fav.alcoholMg, fav.description, { productId: fav.productId, kcal: fav.kcal });
    return drankView(ctx, p, fav.description);
  }),
  jm: withProfile((ctx, p) => mixesView(ctx, p)),
  jml: withProfile((ctx, p, arg) => {
    const mix = ctx.kili.services.mixes.get(p.id, Number(arg));
    if (!mix) return mixesView(ctx, p, S.juo.mixes.gone);
    ctx.kili.services.drinks.add(p.id, mix.alcoholMg, mix.name, { kcal: mix.kcal });
    return drankView(ctx, p, mix.name);
  }),
  jfa: withProfile((ctx, p) => {
    const last = ctx.kili.services.drinks.last(p.id);
    if (!last) return favoritesView(ctx, p, S.juo.favorites.no_drinks);
    const result = ctx.kili.services.favorites.add(p.id, last);
    return favoritesView(ctx, p, fmt(S.juo.favorites[result === "added" ? "added" : result], { name: last.description, max: MAX_FAVORITES }));
  }),
  jfr: withProfile((ctx, p, arg) => {
    const { favorites } = ctx.kili.services;
    const fav = favorites.get(p.id, Number(arg));
    if (!fav || !favorites.remove(p.id, fav.id)) return favoritesView(ctx, p, S.juo.favorites.gone);
    return favoritesView(ctx, p, fmt(S.juo.favorites.removed, { name: fav.description }));
  }),
  jo: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "customDrink" });
    return customDrinkView();
  }),
  jk: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "late", drinks: [] });
    return lateView(S.juo.late.on_select);
  }),
  jks: withProfile((ctx, p) => {
    const { pending, drinks } = ctx.kili.services;
    const state = pending.get(ctx.kili.identityId!);
    pending.clear(ctx.kili.identityId!);
    if (state?.kind !== "late" || state.hours === undefined || state.drinks.length === 0) {
      return lateView(S.juo.late.nothing_to_save);
    }
    drinks.addLate(
      p.id,
      state.drinks.map((d) => ({
        description: `${S.juo.late.drink_name} ${d.cl}cl ${d.vol}%`,
        mg: alcoholMgFromClPercent(d.cl, d.vol),
      })),
      state.hours,
    );
    return juoView(
      ctx,
      p,
      fmt(S.juo.late.saved, {
        drink_response: randomDrinkResponse(),
        count: state.drinks.length,
        short: raw(shortPermilles(ctx, p)),
      }),
    );
  }),
  ju: withProfile((ctx, p) => {
    const last = ctx.kili.services.drinks.last(p.id);
    if (!last) return { text: header(S.juo.undo.title) + S.juo.undo.no_drinks, keyboard: [back("j")] };
    return {
      text: header(S.juo.undo.title) + fmt(S.juo.undo.on_select, { name: last.description, created: dateTime(last.createdAt) }),
      keyboard: [[btn(S.yes, `juy:${last.id}`)], back("j")],
    };
  }),
  juy: withProfile((ctx, p, arg) => {
    const { drinks } = ctx.kili.services;
    const last = drinks.last(p.id);
    // Only undo the drink that was shown in the confirmation.
    if (!last || String(last.id) !== arg) return juoView(ctx, p, S.juo.undo.no_drinks);
    drinks.undoLast(p.id);
    const e = drinks.ebacFor(p);
    return juoView(ctx, p, fmt(S.juo.undo.success, { permilles: num(e.permilles), permilles30Min: num(e.permilles30Min) }));
  }),
};
