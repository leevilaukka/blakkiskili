// Typed-input steps of the menu flows (private chat only), and CSV import via documents.

import type { BotContext, MenuCtx } from "./context.ts";
import { isZip } from "../services/importer.ts";
import type { PendingState } from "../services/pending.ts";
import { displayName, importResultText, zipImportText } from "./context.ts";
import {
  consumptionView,
  customDrinkView,
  drankText,
  genderKeyboard,
  juoView,
  lateView,
  logServing,
  searchResultsView,
  customAmountView,
  customStepView,
  findDrink,
  profileViewFor,
  saveCustomProduct,
  productView,
  registerTermsView,
  reportView,
  registerView,
} from "./menu.ts";
import { back, sendHtml, sendView, type View } from "./ui.ts";
import { S } from "../strings.ts";
import { fmt, raw } from "../lib/format.ts";
import {
  alcoholMgFromClPercent,
  isAlcoholAmountOutOfLimits,
  parseIntStrict,
  parseNumber,
} from "../lib/units.ts";
import { isValidHeight, isValidWeight, webName } from "../services/accounts.ts";
import { customCatalogDrink, customDrinkId, customServing, parseAmount } from "../lib/servings.ts";
import { ABV_MAX, ABV_MIN, cleanProductName, cleanReportMessage, SIZE_MAX_L, SIZE_MIN_L } from "../services/customproducts.ts";
import { productReportNotice } from "./admin.ts";
import { restrictionText } from "./restricted.ts";

/** What one typed answer did: the view to show, and the flow's state after it. */
export interface FlowStep {
  view: View;
  /** The state to keep: the same object when unchanged, null when the flow ended. */
  next: PendingState | null;
  /** The answer was accepted (false: the view explains what was wrong). */
  ok: boolean;
}

/**
 * Handles a private text message. Returns false if no flow was waiting for it. The steps are
 * flowStep's; this keeps the state in Pending, as Telegram has no forms.
 */
export async function handleFlowText(ctx: BotContext, text: string): Promise<boolean> {
  const { identityId: userId, services } = ctx.kili;
  if (!userId) return false;
  const state = services.pending.get(userId);
  if (!state) return false;
  if (state.kind === "import") {
    if (state.step !== "files") return false;
    await sendHtml(ctx, S.import.send_files, [back("s")]);
    return true;
  }
  const step = await flowStep(ctx, state, text);
  if (!step) return false;
  if (step.next === null) services.pending.clear(userId);
  else if (step.next !== state) services.pending.set(userId, step.next);
  await sendView(ctx, step.view);
  return true;
}

/**
 * One typed answer to a flow's question, on any platform: Telegram feeds it the next message,
 * the Discord bot each field of a form (src/discord/). Null when the flow doesn't apply (no
 * account, or a file import, which is Telegram's own).
 */
export async function flowStep(ctx: MenuCtx, state: PendingState, text: string): Promise<FlowStep | null> {
  const { services, profile } = ctx.kili;
  const words = text.trim().split(/\s+/).filter(Boolean);
  const stay = (view: View, ok = false): FlowStep => ({ view, next: state, ok });
  const go = (view: View, next: PendingState | null): FlowStep => ({ view, next, ok: true });

  switch (state.kind) {
    case "register": {
      if (state.step === "weight") {
        const weight = parseIntStrict(words[0]);
        if (!isValidWeight(weight)) return stay(registerView(S.register.weight_error));
        return go(registerView(S.register.height), { ...state, step: "height", weight });
      }
      if (state.step === "height") {
        const height = parseIntStrict(words[0]);
        if (!isValidHeight(height)) return stay(registerView(S.register.height_error));
        return go(registerView(S.register.gender, [...genderKeyboard("r:g"), back("s")]), { ...state, step: "gender", height });
      }
      // gender and terms are answered with buttons; repeat the question.
      if (state.step === "gender") {
        return stay(registerView(S.register.gender, [...genderKeyboard("r:g"), back("s")]));
      }
      return stay(registerTermsView(ctx));
    }

    case "customDrink": {
      if (!profile) return null;
      const help = raw(S.juo.oma.help);
      if (words.length !== 2) return stay(customDrinkView(fmt(S.juo.oma.error_words, { help })));
      const cl = parseNumber(words[0], "cl");
      const vol = parseNumber(words[1], "%");
      if (!Number.isFinite(cl) || cl <= 0) return stay(customDrinkView(fmt(S.juo.oma.error_cl, { help })));
      if (!Number.isFinite(vol) || vol <= 0 || vol >= 100) return stay(customDrinkView(fmt(S.juo.oma.error_vol, { help })));
      const mg = alcoholMgFromClPercent(cl, vol);
      if (isAlcoholAmountOutOfLimits(mg)) return stay(customDrinkView(S.juo.oma.error_exceeds));
      const name = fmt(S.juo.oma.description, { cl, vol });
      services.drinks.add(profile.id, mg, name, { at: ctx.kili.sentAt });
      // Stay in the flow so another custom drink can be typed right away.
      return stay(juoView(ctx, profile, drankText(ctx, profile, name)), true);
    }

    case "late": {
      if (!profile) return null;
      if (state.hours === undefined) {
        const hours = parseNumber(words[0]);
        if (!Number.isFinite(hours) || hours < 0 || hours > 24) return stay(lateView(S.juo.late.hours_error));
        return go(lateView(S.juo.late.input_drinks), { ...state, hours });
      }
      if (words.length < 2 || words.length % 2 !== 0) return stay(lateView(S.juo.late.words_error, state.drinks.length > 0));
      const added: { cl: number; vol: number }[] = [];
      for (let i = 0; i < words.length; i += 2) {
        const cl = parseNumber(words[i], "cl");
        const vol = parseNumber(words[i + 1], "%");
        const n = i / 2 + 1;
        if (!Number.isFinite(cl) || !Number.isFinite(vol) || cl <= 0 || cl > 250 || vol <= 0 || vol >= 100) {
          return stay(lateView(fmt(S.juo.late.drink_error, { drink: n }), state.drinks.length > 0));
        }
        if (isAlcoholAmountOutOfLimits(alcoholMgFromClPercent(cl, vol))) {
          return stay(lateView(fmt(S.juo.late.out_of_limits, { drink: n }), state.drinks.length > 0));
        }
        added.push({ cl, vol });
      }
      const drinks = [...state.drinks, ...added];
      return go(
        lateView(
          fmt(S.juo.late.drinks_correct, {
            count: added.length,
            list: drinks.map((d) => `${d.cl}cl ${d.vol}%`).join("\n"),
          }),
          true,
        ),
        { ...state, drinks },
      );
    }

    case "editWeight":
    case "editHeight": {
      if (!profile) return null;
      const value = parseIntStrict(words[0]);
      const m = S.asetukset.muokkaa;
      if (state.kind === "editWeight") {
        if (!isValidWeight(value)) return stay({ text: m.weight_error, keyboard: [back("am")] });
        services.accounts.updateWeight(profile.id, value);
      } else {
        if (!isValidHeight(value)) return stay({ text: m.height_error, keyboard: [back("am")] });
        services.accounts.updateHeight(profile.id, value);
      }
      return go(profileViewFor(ctx, state.kind === "editWeight" ? m.paino.changed : m.pituus.changed), null);
    }

    case "editName": {
      if (!profile) return null;
      const name = webName(text);
      if (!name) return stay({ text: S.asetukset.nimi.error, keyboard: [back("amn")] });
      services.accounts.updateName(profile.id, name, null);
      return go(profileViewFor(ctx, fmt(S.asetukset.nimi.typed, { name })), null);
    }

    case "consumptionDays": {
      if (!profile) return null;
      const days = parseIntStrict(words[0]);
      return stay(consumptionView(ctx, profile, days > 0 && days <= 3650 ? days : undefined), true);
    }

    case "productAmount": {
      if (!profile) return null;
      const drink = findDrink(ctx, state.drinkId);
      if (!drink) return { view: juoView(ctx, profile, S.search.gone), next: null, ok: false };
      const litres = parseAmount(text);
      const r = litres === null ? ({ error: "invalid" } as const) : customServing(drink, litres);
      if ("error" in r) {
        const error = r.error === "too_much" ? fmt(S.search.custom_too_much, { q: text.trim().slice(0, 30) }) : S.search.custom_invalid;
        return stay(customAmountView(drink, error));
      }
      return go(juoView(ctx, profile, drankText(ctx, profile, logServing(ctx, profile, drink, r.serving))), null);
    }

    case "customProduct": {
      if (!profile) return null;
      const { ean } = state;
      const C = S.custom;
      if (state.step === "name") {
        const name = cleanProductName(text);
        if (!name) return stay(customStepView(ctx, ean, "name", C.name_error));
        return go(customStepView(ctx, ean, "amount"), { ...state, step: "amount", name });
      }
      if (state.step === "amount") {
        const sizeL = words.length === 2 ? parseAmount(words[0]!) : null;
        const abv = words.length === 2 ? parseNumber(words[1], "%") : NaN;
        if (sizeL === null || !Number.isFinite(abv)) return stay(customStepView(ctx, ean, "amount", C.amount_error));
        if (sizeL < SIZE_MIN_L || sizeL > SIZE_MAX_L) return stay(customStepView(ctx, ean, "amount", C.size_error));
        if (abv < ABV_MIN || abv > ABV_MAX) return stay(customStepView(ctx, ean, "amount", C.abv_error));
        const kind = state.productKind;
        if (customCatalogDrink({ ean, kind, name: state.name ?? "", sizeL, abv, kcal100: null }).servings.length === 0) {
          return stay(customStepView(ctx, ean, "amount", C.no_serving));
        }
        return go(customStepView(ctx, ean, "kcal"), { ...state, step: "kcal", sizeL, abv });
      }
      const kcal100 = parseNumber(text.replace(/\s+/g, ""), "kcal");
      if (!Number.isFinite(kcal100) || kcal100 < 0 || kcal100 >= 1000) {
        return stay(customStepView(ctx, ean, "kcal", C.kcal_error));
      }
      if (!state.name || !state.sizeL || !state.abv) return { view: juoView(ctx, profile), next: null, ok: false };
      const { productKind: kind, name, sizeL, abv } = state;
      return go(saveCustomProduct(ctx, profile, { ean, kind, name, sizeL, abv, kcal100 }), null);
    }

    case "productReport": {
      if (!profile) return null;
      const product = services.customProducts.get(state.ean);
      if (!product) return { view: juoView(ctx, profile, S.custom.gone), next: null, ok: false };
      const message = cleanReportMessage(text);
      if (!message) return stay(reportView(product, S.custom.report_error));
      const r = services.customProducts.report(product.ean, profile.id, message);
      if (!r.ok) {
        if (r.reason === "gone") return { view: juoView(ctx, profile, S.custom.gone), next: null, ok: false };
        const why = r.reason === "restricted" ? restrictionText(r.restriction) : S.custom.report_too_many;
        return { view: productView(ctx, customDrinkId(product.ean), why), next: null, ok: false };
      }
      if (r.created) {
        console.log(`Custom barcode product reported: ${product.ean} ${JSON.stringify(product.name)}`);
        void ctx.kili.platform.notifyAdmins(productReportNotice(r.product, message, ctx.kili.config.web.enabled ? ctx.kili.config.web.origin : undefined));
      }
      return go(productView(ctx, customDrinkId(product.ean), S.custom.report_sent), null);
    }

    case "productSearch":
      if (!profile) return null;
      // Stay in the flow: the user can refine the search by typing again.
      return stay(searchResultsView(ctx, profile, text.trim().slice(0, 100)), true);

    case "import":
      return null;
  }
}

// ---------- import ----------

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

async function downloadBytes(ctx: BotContext, fileId: string): Promise<Uint8Array> {
  const file = await ctx.api.getFile(fileId);
  if (!file.file_path) throw new Error("Telegram returned no file_path");
  const res = await fetch(`https://api.telegram.org/file/bot${ctx.kili.config.botToken}/${file.file_path}`);
  if (!res.ok) throw new Error(`File download failed: ${res.status}`);
  return await res.bytes();
}

const decodeText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Handles a document sent in private chat: one CSV file, or a zip of them. */
export async function handleImportDocument(ctx: BotContext) {
  const doc = ctx.message?.document;
  const { identityId: userId, services } = ctx.kili;
  if (!doc || !userId || !ctx.from) return;

  const state = services.pending.get(userId);
  if (state?.kind !== "import" || state.step !== "files") {
    await sendHtml(ctx, S.import.not_in_flow);
    return;
  }
  if ((doc.file_size ?? 0) > MAX_IMPORT_BYTES) {
    await sendHtml(ctx, S.import.too_big);
    return;
  }

  const bytes = await downloadBytes(ctx, doc.file_id);
  const name = displayName(ctx.from);
  if (isZip(bytes)) {
    // importZip reads user.csv first itself, so nothing in a zip has to wait.
    const result = await services.importer.importZip(bytes, ctx.from.id, name);
    await sendHtml(ctx, zipImportText(result));
    if (result.ok && result.files.some((f) => f.result.ok && f.result.kind === "user")) await importWaiting(ctx, userId);
    return;
  }

  const text = decodeText(bytes);
  const kind = services.importer.peek(text);
  if ((kind === "drinks" || kind === "groups") && !services.accounts.byIdentity(userId)) {
    // user.csv may arrive after drinks.csv in the same batch: keep this one for later.
    services.pending.set(userId, { ...state, waitingDrinkFiles: [...(state.waitingDrinkFiles ?? []), doc.file_id] });
    await sendHtml(ctx, S.import.waiting_for_user);
    return;
  }

  const result = await services.importer.import(text, ctx.from.id, name);
  await sendHtml(ctx, importResultText(result));
  if (result.ok && result.kind === "user") await importWaiting(ctx, userId);
}

/** user.csv has made the account: imports the files that arrived before it. */
async function importWaiting(ctx: BotContext, userId: string) {
  const { services } = ctx.kili;
  ctx.kili.profile = services.accounts.byIdentity(userId);
  const waiting = services.pending.get(userId);
  if (waiting?.kind !== "import" || !waiting.waitingDrinkFiles?.length) return;
  services.pending.set(userId, { kind: "import", step: "files" });
  for (const fileId of waiting.waitingDrinkFiles) {
    const r = await services.importer.import(decodeText(await downloadBytes(ctx, fileId)), ctx.from!.id, displayName(ctx.from!));
    await sendHtml(ctx, importResultText(r));
  }
}
