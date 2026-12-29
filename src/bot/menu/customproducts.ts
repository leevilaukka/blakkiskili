// User-added barcode products: adding, editing, deleting and reporting one.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { normalizeEan } from "../../lib/ean.ts";
import { fmt, num, raw } from "../../lib/format.ts";
import { cl, CUSTOM_KINDS, customDrinkId, isCustomKind } from "../../lib/servings.ts";
import type { Profile } from "../../services/accounts.ts";
import { alkoKnows, type CustomProduct, PRODUCTS_PER_ACCOUNT } from "../../services/customproducts.ts";
import { S } from "../../strings.ts";
import { limitNotice } from "../admin.ts";
import type { MenuCtx } from "../context.ts";
import { restrictionText } from "../restricted.ts";
import { back, btn, type View } from "../ui.ts";
import { juoView } from "./drinks.ts";
import { barcodeView, canEditCustom, productView } from "./products.ts";
import { type Handler, header, withProfile } from "./shared.ts";

const customHeader = (editing: boolean) => header(editing ? S.custom.title_edit : S.custom.title_add);

/** "Nyt: …" under a prompt when editing an existing product. */
const currentValue = (value: string | null | undefined) => raw(value ? fmt(S.custom.current, { value }) : "");

/** Step 1 of adding (or editing) a product for a barcode: what kind of drink it is. */
function customKindView(ctx: MenuCtx, ean: string): View {
  const existing = ctx.kili.services.customProducts.get(ean);
  const kind = (k: (typeof CUSTOM_KINDS)[number]) => btn(S.custom.kinds[k], `bk:${ean}:${k}`);
  return {
    text:
      customHeader(!!existing) +
      (existing ? fmt(S.custom.kind_prompt_edit, { ean, name: existing.name }) : fmt(S.custom.kind_prompt, { ean })),
    keyboard: [[kind("olut")], [kind("viini"), kind("kuohu")], [kind("vakeva"), kind("muu")], back("j")],
  };
}

/** The typed steps of adding a product: name, then size and ABV, then energy (skippable). */
export function customStepView(ctx: MenuCtx, ean: string, step: "name" | "amount" | "kcal", error = ""): View {
  const existing = ctx.kili.services.customProducts.get(ean);
  const prefix = error ? error + "\n\n" : "";
  const keyboard = [...(step === "kcal" ? [[btn(S.custom.skip_button, "bs")]] : []), back("j")];
  const prompt =
    step === "name"
      ? fmt(S.custom.name_prompt, { current: currentValue(existing?.name) })
      : step === "amount"
        ? fmt(S.custom.amount_prompt, { current: currentValue(existing && `${cl(existing.sizeL)} cl ${num(existing.abv)} %`) })
        : fmt(S.custom.kcal_prompt, { current: currentValue(existing?.kcal100 != null ? `${num(existing.kcal100)} kcal` : null) });
  return { text: customHeader(!!existing) + prefix + prompt, keyboard };
}

/** Saves the product typed in the flow and opens it, or explains why it couldn't be saved. */
export function saveCustomProduct(
  ctx: MenuCtx,
  profile: Profile,
  data: { ean: string; kind: (typeof CUSTOM_KINDS)[number]; name: string; sizeL: number; abv: number; kcal100: number | null },
): View {
  const { products, customProducts } = ctx.kili.services;
  // The catalogue may have learnt the barcode meanwhile; it always wins.
  const alkoId = products.productIdByEan(data.ean);
  if (alkoId && products.get(alkoId)) return productView(ctx, alkoId, fmt(S.custom.in_catalogue, { ean: data.ean }));
  const r = customProducts.save(data, profile.id, ctx.kili.platform.admin);
  if (!r.ok) {
    if (r.reason === "restricted") return juoView(ctx, profile, restrictionText(r.restriction));
    if (r.reason === "not_allowed") return productView(ctx, customDrinkId(data.ean), S.custom.not_allowed);
    if (r.reason === "too_many" || r.reason === "full") {
      const { config } = ctx.kili;
      const notice = limitNotice(ctx.kili.services, profile.id, r.reason, config.web.enabled ? config.web.origin : undefined);
      if (notice) void ctx.kili.platform.notifyAdmins(notice);
      return juoView(ctx, profile, r.reason === "full" ? S.custom.full : fmt(S.custom.too_many, { max: PRODUCTS_PER_ACCOUNT }));
    }
    return juoView(ctx, profile, S.custom.no_serving); // the flow validates first; not expected
  }
  if (r.created) console.log(`Custom barcode product added: ${r.product.ean} ${JSON.stringify(r.product.name)}`);
  return productView(ctx, customDrinkId(data.ean), r.created ? fmt(S.custom.saved, { ean: data.ean }) : S.custom.updated);
}

/** Why the add/edit flow can't go on for this barcode (Alko knows it, or not the user's product), or null. */
async function customBlockedView(ctx: MenuCtx, ean: string): Promise<View | null> {
  const { products, barcodes, customProducts, restrictions } = ctx.kili.services;
  const profile = ctx.kili.profile;
  const restriction = profile ? restrictions.blocking(profile.id, "products") : null;
  if (restriction) return juoView(ctx, profile!, restrictionText(restriction));
  const alkoId = products.productIdByEan(ean);
  if (alkoId && products.get(alkoId)) return productView(ctx, alkoId, fmt(S.custom.in_catalogue, { ean }));
  const existing = customProducts.get(ean);
  if (existing) return canEditCustom(ctx, existing) ? null : productView(ctx, customDrinkId(ean), S.custom.not_allowed);
  // A new one: not for codes the Worker knows (callback data can name any code). The barcode
  // view then shows Alko's product, or that the lookup failed.
  return (await alkoKnows(ean, products, barcodes)) === "no" ? null : barcodeView(ctx, ean);
}

/** "Ilmoita virheestä": asks what is wrong with a user-added product. */
export function reportView(p: CustomProduct, error = ""): View {
  return {
    text: header(S.custom.title_report) + (error ? error + "\n\n" : "") + fmt(S.custom.report_prompt, { name: p.name, ean: p.ean }),
    keyboard: [back(`p:${customDrinkId(p.ean)}`)],
  };
}

export const CUSTOM_PRODUCT_NODES: Record<string, Handler> = {
  // ➕ Lisää tuote / ✏️ Muokkaa tuotetta (user-added barcode products): pick the kind of drink
  bn: withProfile(async (ctx, p, arg) => {
    const ean = normalizeEan(arg ?? "");
    if (!ean) return juoView(ctx, p);
    return (await customBlockedView(ctx, ean)) ?? customKindView(ctx, ean);
  }),
  // The kind was picked: the next message is the name
  bk: withProfile(async (ctx, p, arg) => {
    const [rawEan, kind] = (arg ?? "").split(":");
    const ean = normalizeEan(rawEan ?? "");
    if (!ean || !kind || !isCustomKind(kind)) return juoView(ctx, p);
    const blocked = await customBlockedView(ctx, ean);
    if (blocked) return blocked;
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "customProduct", ean, productKind: kind, step: "name" });
    return customStepView(ctx, ean, "name");
  }),
  // Ohita: no energy given. When editing, the old value stays.
  bs: withProfile((ctx, p) => {
    const { pending, customProducts } = ctx.kili.services;
    const state = pending.get(ctx.kili.identityId!);
    pending.clear(ctx.kili.identityId!);
    if (state?.kind !== "customProduct" || state.step !== "kcal" || !state.name || !state.sizeL || !state.abv) return juoView(ctx, p);
    const { ean, productKind: kind, name, sizeL, abv } = state;
    return saveCustomProduct(ctx, p, { ean, kind, name, sizeL, abv, kcal100: customProducts.get(ean)?.kcal100 ?? null });
  }),
  bd: withProfile((ctx, p, arg) => {
    const product = ctx.kili.services.customProducts.get(arg ?? "");
    if (!product) return juoView(ctx, p, S.custom.gone);
    if (!canEditCustom(ctx, product)) return productView(ctx, customDrinkId(product.ean), S.custom.not_allowed);
    return {
      text: header(S.custom.title_edit) + fmt(S.custom.delete_confirm, { ean: product.ean, name: product.name }),
      keyboard: [[btn(S.yes, `bdy:${product.ean}`), btn(S.no, `p:${customDrinkId(product.ean)}`)]],
    };
  }),
  bdy: withProfile((ctx, p, arg) => {
    const { customProducts } = ctx.kili.services;
    const product = customProducts.get(arg ?? "");
    if (!product) return juoView(ctx, p, S.custom.gone);
    if (!customProducts.delete(product.ean, p.id, ctx.kili.platform.admin)) return productView(ctx, customDrinkId(product.ean), S.custom.not_allowed);
    console.log(`Custom barcode product deleted: ${product.ean} ${JSON.stringify(product.name)}`);
    return juoView(ctx, p, S.custom.deleted);
  }),
  // ⚠️ Ilmoita virheestä: the next message is the report
  br: withProfile((ctx, p, arg) => {
    const product = ctx.kili.services.customProducts.get(arg ?? "");
    if (!product) return juoView(ctx, p, S.custom.gone);
    const restriction = ctx.kili.services.restrictions.blocking(p.id, "reports");
    if (restriction) return productView(ctx, customDrinkId(product.ean), restrictionText(restriction));
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "productReport", ean: product.ean });
    return reportView(product);
  }),
};
