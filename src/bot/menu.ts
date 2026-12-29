// The /start inline menu, ported from the original v4 menu tree (app/commands/start*.js).
// Each node is addressed by a short id in callback data ("m:<node>[:<arg>]") and renders a
// View. The nodes are in menu/, a file for each area. Those that expect typed input set
// a Pending state; any other navigation clears it.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import type { BotContext, MenuCtx } from "./context.ts";
import { CUSTOM_PRODUCT_NODES } from "./menu/customproducts.ts";
import { DRINK_NODES } from "./menu/drinks.ts";
import { HELP_NODES } from "./menu/help.ts";
import { PRODUCT_NODES } from "./menu/products.ts";
import { REGISTER_NODES } from "./menu/register.ts";
import { SETTINGS_NODES } from "./menu/settings.ts";
import { type Handler, startView } from "./menu/shared.ts";
import { STATS_NODES } from "./menu/stats.ts";
import { WEB_NODES } from "./menu/web.ts";
import { editView, type View } from "./ui.ts";

// What the rest of the bots use of the areas.
export { drankText, findDrink, servingButtonText, sessionEnergyText, shortPermilles, standardDrinksText, startView } from "./menu/shared.ts";
export { customDrinkView, favoritesView, favoriteView, juoView, lateView, mixesView } from "./menu/drinks.ts";
export { barcodeView, canEditCustom, customAmountView, logServing, productView, searchResultsView } from "./menu/products.ts";
export { customStepView, reportView, saveCustomProduct } from "./menu/customproducts.ts";
export { consumptionView } from "./menu/stats.ts";
export { anonymityView, profileViewFor } from "./menu/settings.ts";
export { beginRegistration, genderKeyboard, importIntro, registerStartView, registerTermsView, registerView } from "./menu/register.ts";

/** Nodes that continue the current pending flow instead of cancelling it. */
const KEEPS_PENDING = new Set(["r:l", "jks", "r:g", "r:t", "i:y", "bs"]);

const NODES: Record<string, Handler> = {
  s: (ctx) => startView(ctx),
  ...DRINK_NODES,
  ...PRODUCT_NODES,
  ...CUSTOM_PRODUCT_NODES,
  ...WEB_NODES,
  ...STATS_NODES,
  ...SETTINGS_NODES,
  ...REGISTER_NODES,
  ...HELP_NODES,
};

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
