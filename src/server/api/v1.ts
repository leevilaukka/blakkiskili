// The public API for people's own scripts, opened with a personal token (docs/api.md):
//
//   curl -H "Authorization: Bearer kili_…" https://<site>/api/v1/estimate
//
// Its answers are a promise to scripts we can't see: add fields freely, but never rename, remove or
// change one. So they are written out here, not the site's own views. Only the account's own data:
// nothing about its groups, which is other people's too. A token may be for the estimate alone; one
// made for it may log drinks and take them back, or add and remove favourites; nothing here changes
// or deletes anything else.

import { chartTimes } from "../../../shared/chartwire.ts";
import { buildChartData } from "../../lib/chart.ts";
import { normalizeEan } from "../../lib/ean.ts";
import { PERIODS, periodTotals, type Period } from "../../lib/periods.ts";
import { customCatalogDrink, scannedServing } from "../../lib/servings.ts";
import { DAY_MS, HOUR_MS, toStandardDrinks } from "../../lib/units.ts";
import { EBAC_WINDOW_MS, type Drink, type DrinkCursor } from "../../services/drinks.ts";
import { MAX_FAVORITES, type Favorite } from "../../services/favorites.ts";
import type { ServingDrink } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, Routes } from "./context.ts";
import { cleanText } from "../../lib/mix.ts";
import { v1DrinkRequest, v1FavoriteRequest } from "../schemas.ts";
import { addCustom, addDrink, customDrink, logOnce } from "./drinks.ts";
import { matchEan } from "./barcodes.ts";
import { apiToken, favoritesApiToken, loggingApiToken, readingApiToken } from "./guards.ts";
import { asLogged } from "./products.ts";

const PAGE = 100;
const PAGE_MAX = 200;
/** A drink can be taken back by its key until it is this old: a little more than it may be backdated. */
const TAKE_BACK_MS = 8 * DAY_MS;
const TOTALS = 30;
const TOTALS_MAX = 366;

const iso = (ms: number) => new Date(ms).toISOString();

const toDrink = (d: Drink) => ({
  id: d.id,
  time: iso(d.createdAt),
  description: d.description,
  alcoholGrams: d.alcoholMg / 1000,
  standardDrinks: toStandardDrinks(d.alcoholMg / 1000),
  kcal: d.kcal,
});

const toFavorite = (f: Favorite) => ({
  id: f.id,
  description: f.description,
  alcoholGrams: f.alcoholMg / 1000,
  standardDrinks: toStandardDrinks(f.alcoholMg / 1000),
  kcal: f.kcal,
});

/** An ISO 8601 time with its zone, in epoch ms; null when it isn't one. */
function readTime(given: string): number | null {
  const raw = given.replace(/ (?=\d\d:\d\d$)/, "+"); // a "+02:00" that wasn't URL-encoded arrives as a space
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(raw)) return null;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : at;
}

export function v1Routes({ services, now, limits }: Api): Routes {
  const { drinks, favorites, mixes } = services;
  return {
    // The estimate now, and the session it comes from (drinks with no pause of 6 h).
    "/api/v1/estimate": {
      GET: apiToken((c) => {
        const t = now();
        const { permilles, burnHours } = drinks.ebacFor(c.user);
        const session = drinks.session(c.user.id, t);
        return json({
          time: iso(t),
          permille: permilles,
          soberAt: burnHours > 0 ? iso(t + burnHours * HOUR_MS) : null,
          session: c.tokenRights!.canReadDrinks
            ? {
                startedAt: session[0] ? iso(session[0].createdAt) : null,
                drinks: session.length,
                standardDrinks: toStandardDrinks(session.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
              }
            : null,
        });
      }),
    },

    // The home page's curve: the last 24 h and the next 12, every quarter of an hour and now.
    "/api/v1/curve": {
      GET: apiToken((c) => {
        const t = now();
        const id = c.user.id;
        const chart = buildChartData([{ id, name: "", body: c.user, drinks: drinks.since(id, t - EBAC_WINDOW_MS) }], t);
        const points = chart.lines[0]?.points ?? chartTimes(chart).map((at) => [at, 0] as const); // no line while it is all zero
        return json({ time: iso(t), points: points.map(([at, permille]) => ({ time: iso(at), permille })) });
      }),
    },

    // ?by=day|week|month and ?count=: the current one first.
    "/api/v1/totals": {
      GET: readingApiToken((c) => {
        const by = c.url.searchParams.get("by") ?? "day";
        const count = c.url.searchParams.get("count") ?? String(TOTALS);
        if (!(PERIODS as readonly string[]).includes(by) || !/^[1-9]\d{0,2}$/.test(count) || Number(count) > TOTALS_MAX) return fail(400, "bad_request");
        const totals = periodTotals(by as Period, Number(count), now(), (from) => drinks.since(c.user.id, from - 1));
        return json({ by, totals: totals.map((t) => ({ from: t.from, drinks: t.drinks, alcoholGrams: t.alcoholMg / 1000, standardDrinks: toStandardDrinks(t.alcoholMg / 1000) })) });
      }),
    },

    // ?from= (inclusive), ?to= (exclusive), ?limit=, and ?before= the last page's `next`. Newest first.
    "/api/v1/drinks": {
      GET: readingApiToken((c) => {
        const query = c.url.searchParams;
        const [from, to] = ["from", "to"].map((name) => (query.has(name) ? readTime(query.get(name)!) : undefined));
        const limit = query.get("limit") ?? String(PAGE);
        const before = query.get("before");
        const cursor = before === null ? null : /^(\d{1,15})\.(\d{1,15})$/.exec(before);
        if (from === null || to === null || !/^[1-9]\d{0,3}$/.test(limit) || (before !== null && !cursor)) return fail(400, "bad_request");
        const size = Math.min(Number(limit), PAGE_MAX);
        const after: DrinkCursor | undefined = cursor ? { at: Number(cursor[1]), id: Number(cursor[2]) } : undefined;
        // One extra row tells whether there is another page.
        const rows = drinks.page(c.user.id, { from, to }, size + 1, after);
        const page = rows.slice(0, size);
        const last = page.at(-1);
        return json({ drinks: page.map(toDrink), next: rows.length > size && last ? `${last.createdAt}.${last.id}` : null });
      }),

      // { cl, percent, name? }, { favoriteId }, { mixId } or { ean, cl? }, and time?, key?: 201 and the drink, or 200 when its key was logged already.
      POST: loggingApiToken(async (c) => {
        const data = await c.parse(v1DrinkRequest);
        if (!data) return fail(400, "bad_request");
        const time = data.time === undefined ? undefined : readTime(data.time);
        if (time === null) return fail(422, "invalid_time");
        const id = c.user.id;
        let add: (at?: number) => Drink | Response;
        if (data.favoriteId !== undefined) {
          const { favoriteId } = data;
          add = (at) => addDrink(services, id, { kind: "favorite", id: favoriteId }, at);
        } else if (data.mixId !== undefined) {
          const { mixId } = data;
          add = (at) => addDrink(services, id, { kind: "mix", id: mixId }, at);
        } else if (data.ean !== undefined) {
          // A retry needs no lookup: logOnce answers it by its key.
          const handled = data.key !== undefined && (drinks.byKey(id, data.key) !== null || drinks.wasDeleted(id, data.key));
          const scanned = handled ? null : await scannedDrink(c, data.ean, data.cl);
          if (scanned instanceof Response) return scanned;
          add = (at) => (scanned ? drinks.add(id, scanned.alcoholMg, scanned.description, { at, productId: scanned.productId, kcal: scanned.kcal }) : fail(410, "taken_back"));
        } else {
          const { cl, percent } = data;
          const name = data.name === undefined ? undefined : cleanText(data.name);
          if (name === null) return fail(422, "invalid_name");
          add = (at) => addCustom(services, id, cl, percent, { at, name });
        }
        const logged = logOnce(services, id, { key: data.key, at: time }, add);
        if (logged instanceof Response) return logged;
        services.accounts.touch(id); // someone drank it: the account is in use, unlike when a script reads
        return json(toDrink(logged.drink), logged.created ? 201 : 200);
      }),
    },

    // Takes back the drink logged with this key, now or later: the drink itself may still be on its way.
    "/api/v1/drinks/key/:key": {
      DELETE: loggingApiToken((c) => {
        const key = c.param("key", /^[A-Za-z0-9_-]{16,64}$/);
        if (!key) return fail(404, "not_found");
        // Scripts' keys may be easy to guess: a leaked token mustn't clear the history with them.
        const drink = drinks.byKey(c.user.id, key);
        if (drink && drink.createdAt < now() - TAKE_BACK_MS) return fail(409, "too_old");
        return json({ ok: true, deleted: drinks.deleteByKey(c.user.id, key) });
      }),
    },

    "/api/v1/mixes": {
      GET: readingApiToken((c) =>
        json({
          mixes: mixes.list(c.user.id).map((m) => ({ id: m.id, name: m.name, cl: m.cl, alcoholGrams: m.alcoholMg / 1000, standardDrinks: toStandardDrinks(m.alcoholMg / 1000), kcal: m.kcal })),
        }),
      ),
    },

    // Oldest first, as everywhere.
    "/api/v1/favorites": {
      GET: readingApiToken((c) => json({ favorites: favorites.list(c.user.id).map(toFavorite), max: MAX_FAVORITES })),

      // { drinkId } or { cl, percent, name? }: 201 and the favourite, or 200 when it is one already.
      POST: favoritesApiToken(async (c) => {
        const data = await c.parse(v1FavoriteRequest);
        if (!data) return fail(400, "bad_request");
        const id = c.user.id;
        let drink: Pick<Drink, "description" | "alcoholMg" | "productId" | "kcal">;
        if ("drinkId" in data) {
          const logged = drinks.get(id, data.drinkId);
          if (!logged) return fail(404, "not_found");
          drink = logged;
        } else {
          const name = data.name === undefined ? undefined : cleanText(data.name);
          if (name === null) return fail(422, "invalid_name");
          const custom = customDrink(data.cl, data.percent, name);
          if (custom instanceof Response) return custom;
          drink = { ...custom, productId: null, kcal: null };
        }
        const result = favorites.add(id, drink);
        if (result === "full") return fail(409, "favorites_full");
        return json(toFavorite(favorites.same(id, drink)!), result === "added" ? 201 : 200);
      }),
    },

    "/api/v1/favorites/:id": {
      DELETE: favoritesApiToken((c) => {
        const id = c.param("id", /^\d{1,15}$/);
        return id && favorites.remove(c.user.id, Number(id)) ? json({ ok: true }) : fail(404, "not_found");
      }),
    },
  };
  /** What a scanned package holds, looked up as on the site (barcodes.ts), or the answer why it can't be logged. */
  async function scannedDrink(c: Ctx, code: string, cl?: number): Promise<ServingDrink | Response> {
    const ean = normalizeEan(code);
    if (!ean) return fail(422, "invalid_barcode");
    if (limits.barcode.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
    const match = await matchEan(services, ean);
    switch (match.status) {
      case "custom":
      case "found": {
        const drink = match.status === "custom" ? customCatalogDrink(match.product) : match.drink;
        const r = scannedServing(drink, match.status === "custom" ? drink.id : match.productId, cl === undefined ? undefined : cl / 100);
        if (!r) return fail(422, "size_needed");
        if ("error" in r) return fail(422, r.error === "too_much" ? "too_much" : "invalid_amount");
        return asLogged(drink, r.serving);
      }
      case "alcohol_free":
        return fail(422, "alcohol_free");
      case "unknown":
      case "gone":
        return fail(404, "unknown_barcode");
      case "invalid":
        return fail(422, "invalid_barcode");
      case "rate-limited":
        return fail(429, "barcode_rate_limited");
      case "unavailable":
        return fail(503, "barcode_unavailable");
    }
  }
}
