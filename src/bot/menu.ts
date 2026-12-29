// The /start inline menu, ported from the original v4 menu tree (app/commands/start*.js).
// Each node is addressed by a short id in callback data ("m:<node>[:<arg>]") and renders a
// View. Nodes that expect typed input set a Pending state; any other navigation clears it.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import type { BotContext, MenuCtx } from "./context.ts";
import { contactExtras, privacyPages, privacySummaryHtml, retentionText, termsHtml, webPrivacyText } from "./context.ts";
import { back, btn, editView, type View } from "./ui.ts";
import { PLATFORM_NAMES, S, STRINGS, randomDrinkResponse } from "../strings.ts";
import { currentLocale, INTL_LOCALES, isLocale, LOCALES, switchLocale, type Locale } from "../i18n.ts";
import { rememberLanguage } from "./language.ts";
import { formatLinkCode, LINK_CODE_TTL_MS } from "../services/identities.ts";
import { isPlatform } from "../lib/ids.ts";
import { MINI_APP_PATH } from "../server/static.ts";
import { normalizeEan } from "../lib/ean.ts";
import { CATALOG, findPreset, presetName, type DrinkCategory } from "../lib/catalog.ts";
import { dateTime, drinkList, fmt, hoursMinutes, num, raw } from "../lib/format.ts";
import { alcoholMgFromClPercent, DAY_MS, HOUR_MS, MINUTE_MS, roundTo, STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import type { Profile } from "../services/accounts.ts";
import type { Gender } from "../lib/alcomath.ts";
import type { InlineKeyboardButton } from "grammy/types";
import {
  cl,
  CUSTOM_KINDS,
  customCatalogDrink,
  customDrinkId,
  customServing,
  eanOfCustomDrinkId,
  isAlkoProductId,
  productPhotoUrl,
  isCustomKind,
  emojiFor,
  euros,
  packCount,
  pricePerStandardDrink,
  resolveServing,
  servingDescription,
  splitAmount,
  type CatalogDrink,
  type Serving,
} from "../lib/servings.ts";
import type { Energy } from "../services/drinks.ts";
import { MAX_FAVORITES } from "../services/favorites.ts";
import { alkoKnows, PRODUCTS_PER_ACCOUNT, type CustomProduct } from "../services/customproducts.ts";
import { limitNotice } from "./admin.ts";
import { SCREEN_PRESENCES, type SignupSource } from "../../shared/api.ts";
import { restrictionText } from "./restricted.ts";
import { groupListingText } from "./grouplisting.ts";
import { isOldDrinksMonths, OLD_DRINKS_MONTHS, type OldDrinksCounts, type OldDrinksMonths } from "../../shared/olddrinks.ts";

type Handler = (ctx: MenuCtx, arg: string | undefined) => View | Promise<View>;

const genderLabel = (g: Gender) => (g === "mies" ? S.male : S.female);

// ---------- shared view pieces ----------

function header(title: string, profile?: Profile | null, ctx?: MenuCtx): string {
  let h = fmt(S.header, { title });
  if (profile && ctx) {
    const e = ctx.kili.services.drinks.ebacFor(profile);
    h += fmt(S.header_permilles, { permilles: num(e.permilles), permilles30Min: num(e.permilles30Min) });
  }
  return h;
}

/** "1 450" ("1,450" in English): rounded to 10 kcal, since it's an estimate. */
const kcalText = (kcal: number) => (Math.round(kcal / 10) * 10).toLocaleString(INTL_LOCALES[currentLocale()]);

/** S.energy.unknown when some drinks have no energy data. */
const unknownEnergy = (e: Energy) => raw(e.unknown > 0 ? fmt(S.energy.unknown, { count: e.unknown }) : "");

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

// ---------- root ----------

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

// ---------- Web ----------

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

// ---------- Ryhmät ----------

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

// ---------- Juo ----------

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

// ---------- Product search (Alkometriikka) ----------

/** "🍺 Karjala · 50 cl" (one serving or a typed amount) or "🥃 Jaloviina *** · 38 %". */
function productButtonText(d: CatalogDrink, amount?: Serving): string {
  const one = amount ?? (d.servings.length === 1 ? d.servings[0] : undefined);
  return `${emojiFor(d.product)} ${d.name} · ${one ? one.label : `${d.product.abv} %`}`;
}

/** "0.9 annosta": a serving's standard drinks. */
export const standardDrinksText = (s: Serving) => fmt(S.standard_drinks, { n: s.standardDrinks.toFixed(1) });

export const servingButtonText = (s: Serving) =>
  [s.label, standardDrinksText(s), s.kcal === null ? null : `${s.kcal} kcal`].filter(Boolean).join(" · ");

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
  ctx.kili.services.drinks.add(profile.id, serving.mg, description, { productId, kcal: serving.kcal });
  return description;
}

/** A drink by id: an Alko product from the catalogue, or a user-added barcode product ("e<ean>"). */
export function findDrink(ctx: MenuCtx, id: string): CatalogDrink | undefined {
  const ean = eanOfCustomDrinkId(id);
  if (!ean) return ctx.kili.services.products.get(id);
  const custom = ctx.kili.services.customProducts.get(ean);
  return custom ? customCatalogDrink(custom) : undefined;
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

// ---------- Barcodes ----------

/** Where a shared view runs, for the anonymous usage counters. */
const surfaceOf = (ctx: MenuCtx): "telegram" | "discord" => (ctx.kili.platform.ref?.platform === "discord" ? "discord" : "telegram");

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

// ---------- User-added barcode products ----------

export const canEditCustom = (ctx: MenuCtx, p: CustomProduct) =>
  !!ctx.kili.profile && ctx.kili.services.customProducts.canEdit(p, ctx.kili.profile.id, ctx.kili.platform.admin);

/** Lines under a user-added product's name (HTML). */
function customDetails(p: CustomProduct): string {
  const lines = [fmt(S.custom.details, { kind: S.custom.kind_names[p.kind], abv: num(p.abv) })];
  if (p.kcal100 !== null) lines.push(`${num(p.kcal100)} kcal / 100 ml`);
  lines.push(fmt(S.custom.added_by_users, { ean: p.ean }));
  return lines.join("\n");
}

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

function drankView(ctx: MenuCtx, profile: Profile, drinkName: string): View {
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

// ---------- Tilastoja ----------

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

// ---------- Asetukset ----------

function profileView(profile: Profile, notice = ""): View {
  const m = S.asetukset.muokkaa;
  return {
    text:
      header(S.asetukset.title) +
      (notice ? notice + "\n\n" : "") +
      fmt(m.on_select, {
        name: profile.name,
        weight: profile.weight,
        height: profile.height,
        gender: genderLabel(profile.gender),
        created: dateTime(profile.createdAt),
      }),
    keyboard: [
      [btn(m.paino.button, "amw"), btn(m.pituus.button, "amh")],
      [btn(m.sukupuoli.button, "amg"), btn(S.asetukset.nimi.button, "amn")],
      [btn(fmt(S.asetukset.kuvaaja.button, { choice: profile.chartName === "username" ? S.asetukset.kuvaaja.username : S.asetukset.kuvaaja.full }), "amk")],
      back("a"),
    ],
  };
}

export function profileViewFor(ctx: MenuCtx, notice = ""): View {
  const p = ctx.kili.profile ? ctx.kili.services.accounts.get(ctx.kili.profile.id) : null;
  return p ? profileView(p, notice) : startView(ctx);
}

function settingsView(ctx: MenuCtx, notice = ""): View {
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + S.asetukset.on_select,
    keyboard: [
      [btn(S.asetukset.muokkaa.button, "am")],
      [btn(S.language.button, "kl")],
      [btn(S.asetukset.tiedotteet.button, "ai")],
      ...(ctx.kili.config.web.enabled ? [[btn(S.asetukset.nimettomyys.button, "an")]] : []),
      ...(ctx.kili.config.accountLinking ? [[btn(S.asetukset.linkit.button, "al")]] : []),
      [btn(S.asetukset.data.button, "ax")],
      [btn(S.asetukset.vanhat.button, "ao")],
      [btn(S.asetukset.poista.button, "ad")],
      back("s"),
    ],
  };
}

/**
 * Per group: appear on the website's event screens by name, as "Nimetön N", or not at all; a press
 * moves to the next choice. In private, so choosing it isn't announced to the group. Buttons carry
 * the first 16 hex characters of the group id (callback data has 64 bytes); a press only ever
 * matches the user's own groups.
 */
export function anonymityView(ctx: MenuCtx, p: Profile): View {
  const t = S.asetukset.nimettomyys;
  const groups = ctx.kili.services.groups.listFor(p.id);
  return {
    text: header(S.asetukset.title) + t.on_select + (groups.length ? "" : "\n\n" + t.none),
    keyboard: [
      // Button labels are plain text, not HTML: the name goes in as is (fmt would escape it).
      ...groups.map((g) => [btn(({ name: t.shown, anonymous: t.hidden, absent: t.absent } as const)[g.screen].replace("{name}", g.name ?? t.unnamed), `ant:${g.id.slice(0, 16)}`)]),
      back("a"),
    ],
  };
}

const ageText = (months: OldDrinksMonths) =>
  months % 12 ? fmt(S.asetukset.vanhat.months, { n: months }) : fmt(S.asetukset.vanhat.years, { n: months / 12 });
const oldDrinksText = (n: OldDrinksCounts) => fmt(S.asetukset.vanhat.counts, { ...n });

function oldDrinksView(ctx: MenuCtx, p: Profile, notice = ""): View {
  const t = S.asetukset.vanhat;
  const now = ctx.kili.services.oldDrinks.get(p.id);
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + fmt(t.on_select, { now: now ? fmt(t.older, { age: ageText(now) }) : t.off }),
    keyboard: [
      ...OLD_DRINKS_MONTHS.filter((m) => m !== now).map((m) => [btn(fmt(t.choose, { age: ageText(m) }), `ao:${m}`)]),
      ...(now ? [[btn(t.turn_off, "ao:0")]] : []),
      back("a"),
    ],
  };
}

/** Platforms linked to the account; this one (Telegram) can't be unlinked from here. */
function linksView(ctx: MenuCtx, p: Profile, notice = ""): View {
  const ids = ctx.kili.services.identities.list(p.id);
  const list = ids
    .map((i) =>
      fmt(i.id === ctx.kili.identityId ? S.asetukset.linkit.item_current : S.asetukset.linkit.item, {
        platform: PLATFORM_NAMES[i.platform],
      }),
    )
    .join("\n");
  const unlink = ids
    .filter((i) => i.id !== ctx.kili.identityId)
    .map((i) => [btn(fmt(S.asetukset.linkit.unlink, { platform: PLATFORM_NAMES[i.platform] }), `alu:${i.platform}`)]);
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + fmt(S.asetukset.linkit.on_select, { list: raw(list) }),
    keyboard: [[btn(S.asetukset.linkit.create, "alc")], ...unlink, back("a")],
  };
}

// ---------- Language ----------

/** Kieli · Language: the bots' language for this person (src/i18n.ts), the current one ticked. */
function languageView(ctx: MenuCtx, notice = ""): View {
  const now = currentLocale();
  const choice = (l: Locale) => btn(l === now ? S.language.current.replace("{name}", S.language.names[l]) : S.language.names[l], `kl:${l}`);
  return {
    text: header(S.language.title) + (notice ? notice + "\n\n" : "") + S.language.on_select,
    keyboard: [LOCALES.map(choice), back(ctx.kili.profile ? "a" : "s")],
  };
}

// ---------- Registration ----------

export function registerView(body: string, keyboard: View["keyboard"] = [back("s")]): View {
  return { text: header(S.register.title) + body, keyboard };
}

/** Starts registering: the next message is a weight. `source`: the known link the person came through. */
export function beginRegistration(ctx: MenuCtx, source?: SignupSource) {
  const { identityId, services } = ctx.kili;
  if (identityId) services.pending.set(identityId, { kind: "register", step: "weight", ...(source && { source }) });
}

/**
 * Registration's first screen. Someone without an account picks the account's language here (node
 * r:l, Finnish unless picked). Telegram asks for the weight in the same message; Discord's form
 * opens from the button.
 */
export function registerStartView(ctx: MenuCtx): View {
  const now = currentLocale();
  const languages = LOCALES.map((l) => btn(l === now ? S.language.current.replace("{name}", S.language.names[l]) : S.language.names[l], `r:l:${l}`));
  const discord = ctx.kili.platform.ref?.platform === "discord";
  const rows = ctx.kili.profile ? [] : [languages];
  return discord
    ? registerView(S.register.pick_language, [...rows, [btn(S.register.button, "r")], back("s")])
    : registerView(S.register.on_select, [...rows, back("s")]);
}

export const genderKeyboard = (prefix: string) => [[btn(S.male, `${prefix}:m`), btn(S.female, `${prefix}:f`)]];

export function registerTermsView(ctx: MenuCtx): View {
  return registerView(fmt(S.register.terms, { terms: raw(termsHtml(ctx.kili.config)) }), [
    [btn(S.yes, "r:t:y"), btn(S.no, "r:t:n")],
  ]);
}

// ---------- Help ----------

/** A privacy text page, header included: what one Telegram message shows (clip's limit). */
const PRIVACY_PAGE_MAX = 4000;

const textNode = (title: string, text: string, parent: string, more?: string): View => ({
  text: header(title) + text,
  keyboard: [back(parent)],
  more,
});

// ---------- node table ----------

/** Nodes that continue the current pending flow instead of cancelling it. */
const KEEPS_PENDING = new Set(["r:l", "jks", "r:g", "r:t", "i:y", "bs"]);

const withProfile =
  (h: (ctx: MenuCtx, p: Profile, arg: string | undefined) => View | Promise<View>): Handler =>
  (ctx, arg) => {
    const p = ctx.kili.profile;
    return p ? h(ctx, p, arg) : startView(ctx, S.user404);
  };

const NODES: Record<string, Handler> = {
  s: (ctx) => startView(ctx),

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

  // Web, and the web groups under it (not in the start view: the user's choice, 2026-12-25)
  w: withProfile((ctx) => (ctx.kili.config.web.enabled ? webView(ctx) : startView(ctx))),
  g: withProfile((ctx, p, arg) => (ctx.kili.config.web.enabled ? groupsView(ctx, p, arg) : startView(ctx))),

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

  // Asetukset
  a: withProfile((ctx) => settingsView(ctx)),
  am: withProfile((_ctx, p) => profileView(p)),
  amw: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editWeight" });
    return { text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.paino.on_select, { weight: p.weight }), keyboard: [back("am")] };
  }),
  amh: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editHeight" });
    return { text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.pituus.on_select, { height: p.height }), keyboard: [back("am")] };
  }),
  amg: withProfile((ctx, p, arg) => {
    if (arg === "m" || arg === "f") {
      ctx.kili.services.accounts.updateGender(p.id, arg === "m" ? "mies" : "nainen");
      return profileViewFor(ctx, S.asetukset.muokkaa.sukupuoli.changed);
    }
    return {
      text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.sukupuoli.on_select, { gender: genderLabel(p.gender) }),
      keyboard: [...genderKeyboard("amg"), back("am")],
    };
  }),
  // The account's name: a chat login's, kept in step with it, or typed (amo). Telegram and Discord
  // groups show that platform's names whatever is chosen here (GROUP_NAMES in services/groups.ts).
  amn: withProfile((ctx, p, arg) => {
    const { identities } = ctx.kili.services;
    const N = S.asetukset.nimi;
    const logins = identities.followable(p.id);
    const picked = logins.find((l) => l.platform === arg);
    if (picked && identities.followNames(p.id, picked.platform)) {
      return profileViewFor(ctx, fmt(N.follows, { name: picked.name, platform: PLATFORM_NAMES[picked.platform] }));
    }
    const mark = (on: boolean) => (on ? "✓ " : "");
    return {
      text: header(S.asetukset.title) + fmt(N.on_select, { name: p.name }),
      keyboard: [
        ...logins.map((l) => [btn(mark(p.nameFollows === l.platform) + fmt(N.follow, { platform: PLATFORM_NAMES[l.platform], name: l.name }), `amn:${l.platform}`)]),
        [btn(mark(p.nameFollows === null) + N.own, "amo")],
        back("am"),
      ],
    };
  }),
  amo: withProfile((ctx) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editName" });
    return { text: header(S.asetukset.title) + S.asetukset.nimi.prompt, keyboard: [back("amn")] };
  }),
  amk: withProfile((ctx, p, arg) => {
    if (arg === "f" || arg === "u") {
      ctx.kili.services.accounts.updateChartName(p.id, arg === "u" ? "username" : "full");
      return profileViewFor(ctx, S.asetukset.kuvaaja.changed);
    }
    return {
      // The names this platform's groups show (on Telegram, the account's own).
      text: header(S.asetukset.title) + fmt(S.asetukset.kuvaaja.on_select, { full: ctx.kili.platform.names?.fullName ?? p.fullName ?? p.name, username: ctx.kili.platform.names?.name ?? p.name, now: p.chartName === "username" ? S.asetukset.kuvaaja.username : S.asetukset.kuvaaja.full }),
      keyboard: [[btn(S.asetukset.kuvaaja.full, "amk:f"), btn(S.asetukset.kuvaaja.username, "amk:u")], back("am")],
    };
  }),
  // Tiedotteet viesteinä: "push: true" announcements sent as messages, or only shown on the next use.
  ai: withProfile((ctx, p, arg) => {
    const t = S.asetukset.tiedotteet;
    let on = p.announcementMessages;
    let notice = "";
    if (arg === "1" || arg === "0") {
      on = arg === "1";
      ctx.kili.services.accounts.setAnnouncementMessages(p.id, on);
      notice = (on ? t.turned_on : t.turned_off) + "\n\n";
    }
    return {
      text: header(S.asetukset.title) + notice + fmt(t.on_select, { now: on ? t.on : t.off }),
      keyboard: [[btn(on ? t.turn_off : t.turn_on, on ? "ai:0" : "ai:1")], back("a")],
    };
  }),
  // Old drinks deleted automatically: an age is asked about first, as it deletes at once.
  ao: withProfile((ctx, p, arg) => {
    const { oldDrinks } = ctx.kili.services;
    const t = S.asetukset.vanhat;
    if (arg === "0") oldDrinks.set(p.id, null);
    const months = Number(arg);
    if (isOldDrinksMonths(months)) {
      return {
        text: header(S.asetukset.title) + fmt(t.confirm, { age: ageText(months), counts: raw(oldDrinksText(oldDrinks.due(p.id, months))) }),
        keyboard: [[btn(S.yes, `aoy:${months}`), btn(S.no, "ao")]],
      };
    }
    return oldDrinksView(ctx, p, arg === "0" ? t.turned_off : "");
  }),
  aoy: withProfile((ctx, p, arg) => {
    const months = Number(arg);
    if (!isOldDrinksMonths(months)) return oldDrinksView(ctx, p);
    const deleted = ctx.kili.services.oldDrinks.set(p.id, months);
    return oldDrinksView(ctx, p, fmt(S.asetukset.vanhat.turned_on, { counts: raw(oldDrinksText(deleted)) }));
  }),
  ax: withProfile(async (ctx) => {
    await ctx.kili.platform.sendLegacyExport();
    return settingsView(ctx);
  }),
  // Näkyminen näytöillä
  an: withProfile((ctx, p) => (ctx.kili.config.web.enabled ? anonymityView(ctx, p) : settingsView(ctx))),
  ant: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.web.enabled) return settingsView(ctx);
    const g = arg && /^[0-9a-f]{16}$/.test(arg) ? ctx.kili.services.groups.listFor(p.id).find((x) => x.id.startsWith(arg)) : undefined;
    if (g) ctx.kili.services.groups.setScreen(p.id, g.id, SCREEN_PRESENCES[(SCREEN_PRESENCES.indexOf(g.screen) + 1) % SCREEN_PRESENCES.length]!);
    return anonymityView(ctx, p);
  }),

  // Yhdistetyt palvelut
  al: withProfile((ctx, p) => (ctx.kili.config.accountLinking ? linksView(ctx, p) : settingsView(ctx))),
  alc: withProfile((ctx, p) => {
    if (!ctx.kili.config.accountLinking) return settingsView(ctx);
    const { code } = ctx.kili.services.identities.createLinkCode(p.id);
    return {
      text:
        header(S.asetukset.title) +
        fmt(S.asetukset.linkit.code, { code: formatLinkCode(code), minutes: LINK_CODE_TTL_MS / MINUTE_MS }),
      keyboard: [back("al")],
    };
  }),
  alu: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.accountLinking || !arg || !isPlatform(arg)) return settingsView(ctx);
    return {
      text: header(S.asetukset.title) + fmt(S.asetukset.linkit.unlink_confirm, { platform: PLATFORM_NAMES[arg] }),
      keyboard: [[btn(S.yes, `aluy:${arg}`), btn(S.no, "al")]],
    };
  }),
  aluy: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.accountLinking || !arg || !isPlatform(arg)) return settingsView(ctx);
    // Never the login this message came from: that would lock the user out mid-conversation.
    const current = ctx.kili.services.identities.list(p.id).find((i) => i.id === ctx.kili.identityId);
    if (current?.platform === arg) return linksView(ctx, p);
    const r = ctx.kili.services.identities.unlink(p.id, arg);
    return linksView(ctx, p, r === "ok" ? fmt(S.asetukset.linkit.unlinked, { platform: PLATFORM_NAMES[arg] }) : "");
  }),
  ad: withProfile(() => ({
    text: header(S.asetukset.title) + S.asetukset.poista.on_select,
    keyboard: [[btn(S.yes, "ad1"), btn(S.no, "a")]],
  })),
  ad1: withProfile(() => ({
    text: header(S.asetukset.title) + S.asetukset.poista.double_confirm,
    keyboard: [[btn(S.no, "a"), btn(S.yes, "ad2")]],
  })),
  // Kieli · Language: stored in the account; before there is one, remembered until registration.
  kl: (ctx, arg) => {
    const { profile, identityId, services } = ctx.kili;
    if (!isLocale(arg)) return languageView(ctx);
    if (profile) services.accounts.setLocale(profile.id, arg);
    else if (identityId) rememberLanguage(identityId, arg, services.deps.now());
    // The rest of this update (the view below included) is in the new language.
    switchLocale(arg);
    ctx.kili.locale = arg;
    if (profile) ctx.kili.profile = { ...profile, locale: arg };
    return profile ? settingsView(ctx, S.language.changed) : startView(ctx, S.language.changed);
  },

  ad2: withProfile((ctx, p) => {
    ctx.kili.services.accounts.delete(p.id);
    ctx.kili.profile = null;
    return startView(ctx, S.asetukset.poista.deleted);
  }),

  // Registration (also used to update body data)
  r: (ctx) => {
    if (!ctx.kili.identityId) return startView(ctx);
    beginRegistration(ctx);
    return registerStartView(ctx);
  },
  "r:l": (ctx, arg) => {
    const { profile, identityId, services } = ctx.kili;
    const before = identityId ? services.pending.get(identityId) : null;
    if (identityId) services.pending.clear(identityId);
    if (!identityId || profile || !isLocale(arg)) return startView(ctx);
    rememberLanguage(identityId, arg, services.deps.now());
    switchLocale(arg);
    ctx.kili.locale = arg;
    beginRegistration(ctx, before?.kind === "register" ? before.source : undefined);
    return registerStartView(ctx);
  },
  "r:g": (ctx, arg) => {
    const { identityId: userId, services } = ctx.kili;
    const state = userId ? services.pending.get(userId) : null;
    if (!userId || state?.kind !== "register" || state.step !== "gender" || (arg !== "m" && arg !== "f")) {
      return startView(ctx);
    }
    services.pending.set(userId, { ...state, step: "terms", gender: arg === "m" ? "mies" : "nainen" });
    return registerTermsView(ctx);
  },
  "r:t": async (ctx, arg) => {
    const { identityId: userId, services } = ctx.kili;
    const state = userId ? services.pending.get(userId) : null;
    const { ref, names } = ctx.kili.platform;
    if (!userId || !ref || !names || state?.kind !== "register" || state.step !== "terms") return startView(ctx);
    services.pending.clear(userId);
    if (arg !== "y" || !state.weight || !state.height || !state.gender) {
      return registerView(S.register.terms_rejected);
    }
    const { name, fullName } = names;
    const { created, profile } = services.accounts.register(ref, {
      name,
      fullName,
      weight: state.weight,
      height: state.height,
      gender: state.gender,
      // The language the registration was done in (the platform's, or the one picked).
      locale: currentLocale(),
    });
    if (created && state.source) services.stats.recordSourcedAccount(state.source, "bot");
    ctx.kili.profile = profile;
    const done = created ? fmt(S.register.created, { name }) : S.register.updated;
    const joined = await ctx.kili.platform.joinWaitingGroups(profile.id);
    return startView(ctx, joined ? `${done}\n\n${joined}` : done);
  },

  // Import from the original bot
  i: (ctx) => importIntro(ctx),
  "i:y": (ctx) => {
    const { identityId: userId, services } = ctx.kili;
    if (!userId) return startView(ctx);
    services.pending.set(userId, { kind: "import", step: "files" });
    return { text: header(S.import.title) + S.import.send_files, keyboard: [back("s")] };
  },

  // Help
  h: () => ({
    text: header(S.help.title) + S.help.on_select,
    keyboard: [
      [btn(S.help.general.button, "hg"), btn(S.help.faq.button, "hf"), btn(S.help.privacy.button, "hp")],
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
  hf: () => ({
    text: header(S.help.faq.title) + S.help.faq.on_select,
    keyboard: [
      [btn(S.help.faq.juominen.button, "hfj"), btn(S.help.faq.ryhmat.button, "hfr"), btn(S.help.faq.koodi.button, "hfk")],
      back("h"),
    ],
  }),
  hfj: () => textNode(S.help.faq.juominen.title, S.help.faq.juominen.text + S.help.faq.juominen.bot, "hf"),
  hfr: (ctx) =>
    textNode(S.help.faq.ryhmat.title, S.help.faq.ryhmat.text + (ctx.kili.config.web.enabled ? S.help.faq.ryhmat.web : ""), "hf"),
  hfk: (ctx) => textNode(S.help.faq.koodi.title, fmt(S.help.faq.koodi.text, contactExtras(ctx.kili.config)), "hf"),
};

export function importIntro(ctx: MenuCtx): View {
  const { identityId: userId, services } = ctx.kili;
  if (userId) services.pending.set(userId, { kind: "import", step: "terms" });
  return {
    text: header(S.import.title) + fmt(S.import.intro, { terms: raw(termsHtml(ctx.kili.config)) }),
    keyboard: [[btn(S.yes, "i:y"), btn(S.no, "s")]],
  };
}

/** Splits "r:g:m" into node "r:g" + arg "m", and "d:b33a" into "d" + "b33a". */
function route(data: string): { node: string; arg?: string } {
  const parts = data.split(":");
  if (parts.length >= 2 && NODES[`${parts[0]}:${parts[1]}`]) {
    return { node: `${parts[0]}:${parts[1]}`, arg: parts.slice(2).join(":") || undefined };
  }
  return { node: parts[0]!, arg: parts.slice(1).join(":") || undefined };
}

/** Renders a node without editing anything (used by commands that open a menu). */
export async function renderNode(ctx: MenuCtx, data: string): Promise<View> {
  const { node, arg } = route(data);
  return (NODES[node] ?? NODES.s!)(ctx, arg);
}

/** A button press: the node's view, after clearing the typed-input state unless the node continues it. */
export async function pressNode(ctx: MenuCtx, data: string): Promise<View> {
  const { node, arg } = route(data);
  const handler = NODES[node] ?? NODES.s!;
  const { identityId: userId, services } = ctx.kili;
  if (userId && !KEEPS_PENDING.has(node)) services.pending.clear(userId);
  return handler(ctx, arg);
}

/** The node and its argument of a button's data ("r:g:m" → "r:g" + "m"). */
export const routeNode = (data: string) => route(data);

export async function handleMenuCallback(ctx: BotContext, data: string) {
  await editView(ctx, await pressNode(ctx, data));
}

