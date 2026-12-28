// The public API for people's own scripts, opened with a personal token (docs/api.md):
//
//   curl -H "Authorization: Bearer kili_…" https://<site>/api/v1/estimate
//
// Its answers are a promise to scripts we can't see: add fields freely, but never rename, remove or
// change one. So they are written out here, not the site's own views. Only the account's own data:
// nothing about its groups, which is other people's too. A token made for it may log drinks;
// nothing here changes or deletes what is there.

import { HOUR_MS, toStandardDrinks } from "../../lib/units.ts";
import type { Drink, DrinkCursor } from "../../services/drinks.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { cleanText } from "../../lib/mix.ts";
import { v1DrinkRequest } from "../schemas.ts";
import { addCustom, logOnce } from "./drinks.ts";
import { apiToken, loggingApiToken } from "./guards.ts";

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

/** An ISO 8601 time with its zone, in epoch ms; null when it isn't one. */
function readTime(given: string): number | null {
  const raw = given.replace(/ (?=\d\d:\d\d$)/, "+"); // a "+02:00" that wasn't URL-encoded arrives as a space
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(raw)) return null;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : at;
}

export function v1Routes({ services, now }: Api): Routes {
  const { drinks } = services;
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

      // { cl, percent, name?, time?, key? }: 201 and the drink, or 200 when its key was logged already.
      POST: loggingApiToken(async (c) => {
        const data = await c.parse(v1DrinkRequest);
        if (!data) return fail(400, "bad_request");
        const { cl, percent, key } = data;
        const name = data.name === undefined ? undefined : cleanText(data.name);
        if (name === null) return fail(422, "invalid_name");
        const time = data.time === undefined ? undefined : readTime(data.time);
        if (time === null) return fail(422, "invalid_time");
        const id = c.user.id;
        const logged = logOnce(services, id, { key, at: time }, (at) => addCustom(services, id, cl, percent, { at, name }));
        if (logged instanceof Response) return logged;
        services.accounts.touch(id); // someone drank it: the account is in use, unlike when a script reads
        return json(toDrink(logged.drink), logged.created ? 201 : 200);
      }),
    },
  };
}
