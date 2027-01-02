// The year review (routes/year): the account's year in drinks, worked out when asked and not stored.

import { currentLocale } from "../../i18n.ts";
import { kindOfProduct, yearBounds, yearOf, yearReview, yearsWithDrinks } from "../../lib/yearreview.ts";
import type { YearReview } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { user, userOrVisitor } from "./guards.ts";
import { yearEventRequest } from "../schemas.ts";

export function yearRoutes({ services, auth }: Api): Routes {
  const { drinks } = services;
  return {
    "/api/year/:year": {
      GET: user((c) => {
        const raw = c.param("year", /^\d{4}$/);
        const year = raw === null ? NaN : Number(raw);
        const now = services.deps.now();
        if (!Number.isInteger(year) || year > yearOf(now)) return fail(404, "not_found");
        const years = yearsWithDrinks(drinks.drinkHours(c.user.id));
        // The year before too, for the comparison.
        const list = drinks.between(c.user.id, yearBounds(year - 1).from, yearBounds(year).to);
        // In the account's language, as the request runs (guards.ts): preset names are shown in it.
        // Catalogue drinks by Alko's own type, which tells long drinks and ciders from beers.
        const kind = (d: { productId: string | null }) => {
          const product = d.productId ? services.products.get(d.productId)?.product : undefined;
          return product ? kindOfProduct(product) : null;
        };
        return json(yearReview(list, year, now, currentLocale(), years, kind) satisfies YearReview);
      }),
    },

    // Opened, watched to the end, shared: a count per year and day, never who. Local accounts'
    // visitors count too when those are on (their review is worked out in the browser). A group's
    // review is counted apart from people's own, without telling which group.
    "/api/year/:year/event": {
      POST: userOrVisitor(auth.local)(async (c) => {
        const raw = c.param("year", /^\d{4}$/);
        const year = raw === null ? NaN : Number(raw);
        const data = await c.parse(yearEventRequest);
        if (!data || !(year >= 2000 && year <= yearOf(services.deps.now()))) return fail(400, "bad_request");
        services.stats.recordYearReview(year, data.event, data.group);
        return json({ ok: true });
      }),
    },
  };
}
