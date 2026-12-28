// The public API for people's own scripts, opened with a personal token (docs/api.md):
//
//   curl -H "Authorization: Bearer kili_…" https://<site>/api/v1/estimate
//
// Its answers are a promise to scripts we can't see: add fields freely, but never rename, remove or
// change one. So they are written out here, not the site's own views. Only the account's own data:
// nothing about its groups, which is other people's too. A token made for it may log drinks, or
// add and remove favourites; nothing here changes or deletes anything else.

import { HOUR_MS, toStandardDrinks } from "../../lib/units.ts";
import type { Drink, DrinkCursor } from "../../services/drinks.ts";
import { MAX_FAVORITES, type Favorite } from "../../services/favorites.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { cleanText } from "../../lib/mix.ts";
import { v1DrinkRequest, v1FavoriteRequest } from "../schemas.ts";
import { addCustom, addDrink, customDrink, logOnce } from "./drinks.ts";
import { apiToken, favoritesApiToken, loggingApiToken } from "./guards.ts";

const PAGE = 100;
const PAGE_MAX = 200;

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

export function v1Routes({ services, now }: Api): Routes {
  const { drinks, favorites } = services;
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
          session: {
            startedAt: session[0] ? iso(session[0].createdAt) : null,
            drinks: session.length,
            standardDrinks: toStandardDrinks(session.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
          },
        });
      }),
    },

    // ?from= (inclusive), ?to= (exclusive), ?limit=, and ?before= the last page's `next`. Newest first.
    "/api/v1/drinks": {
      GET: apiToken((c) => {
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

      // { cl, percent, name? } or { favoriteId }, and time?, key?: 201 and the drink, or 200 when its key was logged already.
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

    // Oldest first, as everywhere.
    "/api/v1/favorites": {
      GET: apiToken((c) => json({ favorites: favorites.list(c.user.id).map(toFavorite), max: MAX_FAVORITES })),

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
}
