// Domain services. Nothing in here knows about Telegram: callers pass already-derived keys
// (HMACs) plus raw platform user ids only where they are needed (legacy import and export,
// identity keys and the encrypted contact for warning DMs; see identities.ts). This is the
// seam for other front ends (e.g. an HTTP API for Alkometriikka).

import type { Database } from "bun:sqlite";
import type { Crypto } from "../lib/ids.ts";
import { AdminActions } from "./adminactions.ts";
import { Accounts } from "./accounts.ts";
import { ApiTokens } from "./apitokens.ts";
import { Drinks } from "./drinks.ts";
import { Exports } from "./exports.ts";
import { Feedback } from "./feedback.ts";
import { Favorites } from "./favorites.ts";
import { Mixes } from "./mixes.ts";
import { Hangovers } from "./hangovers.ts";
import { Groups } from "./groups.ts";
import { Growth } from "./growth.ts";
import { Stats } from "./stats.ts";
import { Importer } from "./importer.ts";
import { Pending } from "./pending.ts";
import { Inactivity } from "./inactivity.ts";
import { Announcements } from "./announcements.ts";
import { ANNOUNCEMENTS, type Announcement } from "../announcements.ts";
import { Products } from "./products.ts";
import { Identities } from "./identities.ts";
import { Barcodes } from "./barcodes.ts";
import { CustomProducts } from "./customproducts.ts";
import { WebSessions } from "./websessions.ts";
import { ChangeBus } from "./changebus.ts";
import { Screens } from "./screens.ts";
import { Passkeys } from "./passkeys.ts";
import { PushSubscriptions } from "./push.ts";
import { Calibration } from "./calibration.ts";
import { OldDrinks } from "./olddrinks.ts";
import { Research } from "./research.ts";
import { Restrictions } from "./restrictions.ts";

export interface Deps {
  db: Database;
  crypto: Crypto;
  now: () => number;
}

export interface ServiceOptions {
  announcements?: readonly Announcement[];
  /** Alko catalogue from Alkometriikka; an empty (disabled) catalogue by default. */
  products?: Products;
  /** Barcode links from Alkometriikka; disabled by default. */
  barcodes?: Barcodes;
  /** Web groups can have an event (GROUP_EVENTS); off by default. */
  groupEvents?: boolean;
}

export function createServices(deps: Deps, opts: ServiceOptions = {}) {
  const bus = new ChangeBus();
  const identities = new Identities(deps, bus);
  const accounts = new Accounts(deps, identities, bus);
  const exports = new Exports(deps, accounts);
  const drinks = new Drinks(deps, accounts, bus);
  const favorites = new Favorites(deps);
  const mixes = new Mixes(deps);
  const hangovers = new Hangovers(deps, drinks);
  const groups = new Groups(deps, bus, opts.groupEvents ?? false);
  const stats = new Stats(deps);
  const growth = new Growth(deps);
  const importer = new Importer(deps, accounts, identities, bus);
  const pending = new Pending(deps);
  const inactivity = new Inactivity(deps, accounts, identities);
  const announcements = new Announcements(deps, opts.announcements ?? ANNOUNCEMENTS);
  const products = opts.products ?? new Products();
  const barcodes = opts.barcodes ?? new Barcodes();
  const adminActions = new AdminActions();
  const restrictions = new Restrictions(deps);
  const customProducts = new CustomProducts(deps, restrictions, adminActions);
  const feedback = new Feedback(deps, restrictions, adminActions);
  const webSessions = new WebSessions(deps);
  const apiTokens = new ApiTokens(deps);
  const screens = new Screens(deps, bus);
  const passkeys = new Passkeys(deps, identities);
  const push = new PushSubscriptions(deps);
  const calibration = new Calibration(deps, bus);
  const oldDrinks = new OldDrinks(deps, bus);
  const research = new Research(deps);
  return { passkeys, identities, accounts, adminActions, exports, drinks, favorites, mixes, hangovers, groups, stats, growth, importer, pending, inactivity, announcements, products, barcodes, customProducts, feedback, webSessions, apiTokens, screens, push, calibration, oldDrinks, research, restrictions, bus, deps };
}

export type Services = ReturnType<typeof createServices>;
