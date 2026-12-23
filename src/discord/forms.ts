// Typed input on Discord. Where the Telegram bot waits for the next message (a Pending state), a
// press of the same button opens a modal instead. Its submit runs the button's node first (which
// checks what it checks on Telegram and starts the flow), then feeds the fields one by one to the
// same flowStep the Telegram bot uses, so validation and saving are shared. Flows that go on with
// buttons (the backdated drinks' "Tallenna") keep their state in Pending, exactly as on Telegram;
// the others end with the modal. A question Telegram asks with buttons can be a field of its own
// (registration's gender as a choice, the terms as a checkbox under their text): its value presses
// the same button's node (`presses`), so that step too is Telegram's.

import { termsHtml } from "../bot/context.ts";
import { flowStep } from "../bot/flows.ts";
import { findDrink, pressNode, routeNode } from "../bot/menu.ts";
import { btn, type View } from "../bot/ui.ts";
import type { PendingState } from "../services/pending.ts";
import { cl } from "../lib/servings.ts";
import { num } from "../lib/format.ts";
import { D, S } from "../strings.ts";
import { barcodeLookup, type Attachment } from "./commands.ts";
import { modal, type Field } from "./components.ts";
import type { DiscordCtx } from "./context.ts";

/** custom_id prefix of the modals: "f:" + the data of the button that opened it. */
export const FORM_PREFIX = "f:";

/** What a modal submitted: each field's value by id, and the files of file fields. */
export interface Submitted {
  values: Record<string, string>;
  files: Record<string, Attachment[]>;
}

interface Form {
  title: string;
  fields: Field[];
  /** The Pending kind the node starts; the submit goes on only if the node started it. */
  kind?: PendingState["kind"];
  /** Fields answered by pressing a node with their value, as Telegram's buttons do. */
  presses?: Record<string, (value: string) => string>;
  /** A form of the Discord bot's own (no node behind it): what its submit answers. */
  submit?: (ctx: DiscordCtx, submitted: Submitted) => Promise<View> | View;
}

/** The modal a button opens instead of asking for a typed message; null for ordinary buttons. */
export function formFor(ctx: DiscordCtx, data: string): Form | null {
  // Read per call: D answers in the interaction's language.
  const F = D.forms;
  const { node, arg } = routeNode(data);
  const p = ctx.kili.profile;
  // Nodes that need an account render their "register first" view instead.
  if (!p && node !== "r") return null;
  switch (node) {
    case "jh":
      return { title: F.search.title, kind: "productSearch", fields: [{ id: "q", label: F.search.query, placeholder: F.search.placeholder }] };
    case "pc": {
      const drink = findDrink(ctx, arg ?? "");
      if (!drink) return null;
      return { title: F.amount.title, kind: "productAmount", fields: [{ id: "amount", label: `${F.amount.amount}: ${drink.name}`, placeholder: F.amount.placeholder, max: 30 }] };
    }
    case "jo":
      return { title: F.custom_drink.title, kind: "customDrink", fields: [{ id: "drink", label: F.custom_drink.drink, placeholder: F.custom_drink.placeholder, max: 30 }] };
    case "jk":
      return {
        title: F.late.title,
        kind: "late",
        fields: [
          { id: "hours", label: F.late.hours, placeholder: "3", max: 5 },
          { id: "drinks", label: F.late.drinks, placeholder: F.late.placeholder, long: true, max: 1000 },
        ],
      };
    case "amw":
      return { title: F.weight.title, kind: "editWeight", fields: [{ id: "weight", label: F.weight.weight, value: String(p!.weight), max: 3 }] };
    case "amh":
      return { title: F.height.title, kind: "editHeight", fields: [{ id: "height", label: F.height.height, value: String(p!.height), max: 3 }] };
    case "amo":
      return { title: F.name.title, kind: "editName", fields: [{ id: "name", label: F.name.name, value: p!.nameFollows === null ? p!.name : undefined, max: 32 }] };
    case "r":
      if (!ctx.kili.identityId) return null;
      return {
        title: F.register.title,
        kind: "register",
        fields: [
          { id: "weight", label: F.register.weight, value: p ? String(p.weight) : undefined, max: 3 },
          { id: "height", label: F.register.height, value: p ? String(p.height) : undefined, max: 3 },
          {
            kind: "radio",
            id: "gender",
            label: F.register.gender,
            options: [
              { value: "m", label: S.male, default: p?.gender === "mies" },
              { value: "f", label: S.female, default: p?.gender === "nainen" },
            ],
          },
          { kind: "note", id: "terms_text", html: termsHtml(ctx.kili.config) },
          { kind: "checkbox", id: "terms", label: F.register.terms, description: F.register.terms_description, checked: !!p?.acceptedTerms },
        ],
        presses: { gender: (v) => `r:g:${v}`, terms: (v) => `r:t:${v === "y" ? "y" : "n"}` },
      };
    // /viivakoodi without options: the number or a photo (Telegram takes either as a message).
    case "vk":
      return {
        title: F.barcode.title,
        fields: [
          { id: "numero", label: F.barcode.number, placeholder: "6408430000258", required: false, max: 20 },
          { kind: "file", id: "kuva", label: F.barcode.photo, description: F.barcode.photo_description, required: false },
        ],
        submit: (c, { values, files }) => barcodeLookup(c, values.numero ?? "", files.kuva?.[0]),
      };
    case "bk": {
      const ean = (arg ?? "").split(":")[0] ?? "";
      const existing = ctx.kili.services.customProducts.get(ean);
      return {
        title: existing ? F.product.title_edit : F.product.title_add,
        kind: "customProduct",
        fields: [
          { id: "name", label: F.product.name, value: existing?.name, max: 100 },
          { id: "amount", label: F.product.amount, placeholder: F.product.amount_placeholder, value: existing ? `${cl(existing.sizeL)} ${num(existing.abv)}` : undefined, max: 30 },
          { id: "kcal", label: F.product.kcal, required: false, value: existing?.kcal100 != null ? num(existing.kcal100) : undefined, max: 10 },
        ],
      };
    }
    case "br":
      return { title: F.report.title, kind: "productReport", fields: [{ id: "message", label: F.report.message, long: true, max: 500 }] };
    default:
      return null;
  }
}

/** The modal response data for a button's form. */
export const formModal = (data: string, form: Form) => modal(FORM_PREFIX + data, form.title, form.fields);

/** Flows that continue with buttons keep their state; the rest end with the modal. */
const CONTINUES = new Set<PendingState["kind"]>(["register", "late"]);

/**
 * A submitted modal: the button's node, then each field through flowStep (or the node it presses).
 * Returns the view to show.
 */
export async function submitForm(ctx: DiscordCtx, data: string, submitted: Submitted): Promise<View> {
  const form = formFor(ctx, data);
  if (form?.submit) return form.submit(ctx, submitted);
  const { identityId } = ctx.kili;
  const { pending } = ctx.kili.services;
  // The node itself: starts the flow, or refuses (gone, not allowed, Alko knows the barcode…).
  let view = await pressNode(ctx, data);
  if (!form || !identityId) return view;
  let state = pending.get(identityId);
  if (!state || state.kind !== form.kind) return view;

  for (const field of form.fields) {
    if (field.kind === "note") continue;
    const value = (submitted.values[field.id] ?? "").trim();
    const press = form.presses?.[field.id];
    if (press) {
      // The node reads and moves the flow's state itself; one that didn't move it refused.
      const before = JSON.stringify(state);
      pending.set(identityId, state!);
      view = await pressNode(ctx, press(value));
      state = pending.get(identityId);
      // Terms not accepted: no account; the form can be opened again.
      if (field.kind === "checkbox" && value !== "y") view = { ...view, keyboard: [[btn(D.retry, data)], ...view.keyboard] };
      if (!state || JSON.stringify(state) === before) break;
      continue;
    }
    // An empty energy field is the "Ohita" button: the old value stays (or none).
    if (form.kind === "customProduct" && field.id === "kcal" && !value) {
      view = await pressNode(ctx, "bs");
      state = null;
      break;
    }
    const step = await flowStep(ctx, state!, value);
    if (!step) break;
    view = step.view;
    state = step.next;
    if (!step.ok) {
      // Let them fix it: the same button opens the form again.
      view = { ...view, keyboard: [[btn(D.retry, data)], ...view.keyboard] };
      break;
    }
    if (!state) break;
  }
  if (state && CONTINUES.has(state.kind)) pending.set(identityId, state);
  else pending.clear(identityId);
  return view;
}
