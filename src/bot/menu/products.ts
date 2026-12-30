// Products: Alko's catalogue (Alkometriikka) by search or barcode, and logging one of a product's
// servings.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { normalizeEan } from "../../lib/ean.ts";
import { fmt, num, raw } from "../../lib/format.ts";
import { type CatalogDrink, cl, customDrinkId, customServing, eanOfCustomDrinkId, emojiFor, euros, isAlkoProductId, packCount, pricePerStandardDrink, productPhotoUrl, resolveServing, type Serving, servingDescription, splitAmount } from "../../lib/servings.ts";
import { roundTo } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import type { CustomProduct } from "../../services/customproducts.ts";
import { S } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { back, btn, type View } from "../ui.ts";
import { drankView } from "./drinks.ts";
import { findDrink, type Handler, header, servingButtonText, surfaceOf, withProfile } from "./shared.ts";

/** "🍺 Karjala · 50 cl" (one serving or a typed amount) or "🥃 Jaloviina *** · 38 %". */
function productButtonText(d: CatalogDrink, amount?: Serving): string {
  const one = amount ?? (d.servings.length === 1 ? d.servings[0] : undefined);
  return `${emojiFor(d.product)} ${d.name} · ${one ? one.label : `${d.product.abv} %`}`;
}

/**
 * Search results. With an amount at the end of the query ("jallu 3 cl") every result logs
 * that amount with one tap; otherwise a tap opens the product to pick the amount.
 */
export function searchResultsView(ctx: MenuCtx, profile: Profile, text: string): View {
  const { products, drinks } = ctx.kili.services;
  const { query, litres } = splitAmount(text);
  const results = products.search(query, 8, drinks.recentProductIds(profile.id, 10));
  ctx.kili.services.stats.recordFeature("search", surfaceOf(ctx), results.length ? "found" : "none");
  const rows = results.flatMap((d) => {
    if (litres === undefined) return [[btn(productButtonText(d), `p:${d.id}`)]];
    const r = customServing(d, litres);
    return "serving" in r ? [[btn(productButtonText(d, r.serving), `ps:${d.id}:${r.serving.key}`)]] : [];
  });
  const shown = litres === undefined ? query : `${query} (${cl(litres)} cl)`;
  const body = fmt(rows.length ? S.search.results : litres !== undefined && results.length ? S.search.custom_too_much : S.search.none, { q: shown });
  return { text: header(S.search.title) + body, keyboard: [...rows, back("j")] };
}

/** Logs a catalogue serving and returns the description that was stored. */
export function logServing(ctx: MenuCtx, profile: Profile, drink: CatalogDrink, serving: Serving): string {
  const description = servingDescription(drink, serving);
  // drinks.product_id is an Alko product number; user-added products have none.
  const productId = isAlkoProductId(serving.productId) ? serving.productId : null;
  ctx.kili.services.drinks.add(profile.id, serving.mg, description, { at: ctx.kili.sentAt, productId, kcal: serving.kcal });
  return description;
}

const goneView = (): View => ({
  text: header(S.search.title) + S.search.gone,
  keyboard: [[btn(S.search.button, "jh")], back("j")],
});

/** A product: one button per usual serving, plus a custom amount. */
export function productView(ctx: MenuCtx, drinkId: string, notice = ""): View {
  const drink = findDrink(ctx, drinkId);
  if (!drink) return goneView();
  const ean = eanOfCustomDrinkId(drink.id);
  const custom = ean ? ctx.kili.services.customProducts.get(ean) : null;
  const editable = custom && canEditCustom(ctx, custom);
  return {
    text:
      header(S.search.title) +
      (notice ? notice + "\n\n" : "") +
      fmt(S.search.product, {
        name: `${emojiFor(drink.product)} ${drink.name}`,
        details: raw(custom ? customDetails(custom) : productDetails(ctx, drink)),
      }),
    keyboard: [
      ...drink.servings.map((sv) => [btn(servingButtonText(sv), `ps:${drink.id}:${sv.key}`)]),
      [btn(S.search.custom_button, `pc:${drink.id}`)],
      ...(editable ? [[btn(S.custom.edit_button, `bn:${custom.ean}`), btn(S.custom.delete_button, `bd:${custom.ean}`)]] : []),
      ...(custom && !editable ? [[btn(S.custom.report_button, `br:${custom.ean}`)]] : []),
      [btn(S.search.more, "jh")],
      back("j"),
    ],
    thumbnail: productPhotoUrl(drink),
  };
}

/** What a scanned or typed barcode leads to: its product, or why there isn't one. */
export async function barcodeView(ctx: MenuCtx, input: string): Promise<View> {
  const { barcodes, products, customProducts } = ctx.kili.services;
  const ean = normalizeEan(input);
  const message = (text: string, canAdd = false): View => ({
    text: header(S.barcode.title) + text,
    keyboard: [...(canAdd && ean ? [[btn(S.custom.add_button, `bn:${ean}`)]] : []), [btn(S.search.button, "jh")], back("j")],
  });
  const surface = surfaceOf(ctx);
  const count = (outcome: string) => ctx.kili.services.stats.recordFeature("barcode", surface, outcome);
  if (!ean) {
    count("invalid");
    return message(S.barcode.invalid);
  }

  // Alkometriikka's catalogue knows the barcodes it has seen. Next come the products users have
  // added here, and only then is the API Worker asked (it asks Alko).
  let productId = products.productIdByEan(ean) ?? null;
  const inCatalogue = productId !== null;
  if (!productId) {
    if (customProducts.get(ean)) {
      count("custom");
      return productView(ctx, customDrinkId(ean), fmt(S.barcode.found_custom, { ean }));
    }
    const hit = await barcodes.resolve(ean);
    if (!hit.ok) {
      count(hit.reason === "rate-limited" ? "rate_limited" : "unavailable");
      return message(fmt(hit.reason === "rate-limited" ? S.barcode.rate_limited : S.barcode.unavailable, { ean }));
    }
    productId = hit.productId;
  }
  if (!productId) {
    count("unknown");
    return message(fmt(S.barcode.unknown, { ean }), true);
  }
  if (products.get(productId)) {
    count(inCatalogue ? "catalogue" : "alko");
    return productView(ctx, productId, fmt(S.barcode.found, { ean }));
  }
  const skipped = products.notDrinkable(productId);
  if (skipped) {
    count("alcohol_free");
    return message(fmt(S.barcode.alcohol_free, { ean, name: skipped.name }));
  }
  // Discontinued at Alko, but maybe still sold elsewhere.
  count("gone");
  return message(fmt(S.barcode.gone, { ean }), true);
}

export const canEditCustom = (ctx: MenuCtx, p: CustomProduct) =>
  !!ctx.kili.profile && ctx.kili.services.customProducts.canEdit(p, ctx.kili.profile.id, ctx.kili.platform.admin);

/** Lines under a user-added product's name (HTML). */
function customDetails(p: CustomProduct): string {
  const lines = [fmt(S.custom.details, { kind: S.custom.kind_names[p.kind], abv: num(p.abv) })];
  if (p.kcal100 !== null) lines.push(`${num(p.kcal100)} kcal / 100 ml`);
  lines.push(fmt(S.custom.added_by_users, { ean: p.ean }));
  return lines.join("\n");
}

export function customAmountView(drink: CatalogDrink, error = ""): View {
  return {
    text:
      header(S.search.title) +
      (error ? error + "\n\n" : "") +
      fmt(S.search.custom_prompt, { name: `${emojiFor(drink.product)} ${drink.name}`, abv: drink.product.abv }),
    keyboard: [back(`p:${drink.id}`)],
  };
}

/** "50 cl", "6 × 33 cl", "3 l" */
function packageText(p: CatalogDrink["product"]): string {
  const n = packCount(p.name);
  if (n > 1) return `${n} × ${cl(p.sizeL / n)} cl`;
  return p.sizeL >= 1 ? `${roundTo(p.sizeL, 2)} l` : `${cl(p.sizeL)} cl`;
}

/**
 * Lines under the product name (HTML): maker, country and ABV; energy and the representative
 * package's Alko price; links to the product on Alkometriikka and Alko.
 */
function productDetails(ctx: MenuCtx, d: CatalogDrink): string {
  const p = d.product;
  const lines = [fmt("{x}", { x: [p.maker, p.country, `${p.abv} %`].filter(Boolean).join(" · ") })];
  const perDrink = pricePerStandardDrink(p);
  const facts = [
    p.kcal100 === null ? null : `${p.kcal100} kcal / 100 ml`,
    p.price === null ? null : fmt(S.search.price, { price: euros(p.price), size: packageText(p) }),
    perDrink === null ? null : fmt(S.search.per_standard_drink, { price: euros(perDrink) }),
  ].filter(Boolean);
  if (facts.length) lines.push(facts.join(" · "));
  const links: string[] = [];
  const add = (url: string | undefined, text: string) => {
    if (url) links.push(fmt('<a href="{url}">{text}</a>', { url, text }));
  };
  add(ctx.kili.services.products.pageUrl(p.id), S.search.product_link);
  add(ctx.kili.services.products.alkoUrl(p.id), S.search.alko_link);
  if (links.length) lines.push(links.join(" · "));
  return lines.join("\n");
}

export const PRODUCT_NODES: Record<string, Handler> = {
  jh: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "productSearch" });
    return { text: header(S.search.title) + S.search.prompt, keyboard: [back("j")] };
  }),
  p: withProfile((ctx, p, arg) => productView(ctx, arg ?? "")),
  ps: withProfile((ctx, p, arg) => {
    const [drinkId, key] = (arg ?? "").split(":");
    const drink = findDrink(ctx, drinkId ?? "");
    const serving = drink && resolveServing(drink, key ?? "");
    if (!drink || !serving) return goneView();
    return drankView(ctx, p, logServing(ctx, p, drink, serving));
  }),
  // ✏️ Muu määrä: the next message is the amount
  pc: withProfile((ctx, p, arg) => {
    const drink = findDrink(ctx, arg ?? "");
    if (!drink) return goneView();
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "productAmount", drinkId: drink.id });
    return customAmountView(drink);
  }),
};
