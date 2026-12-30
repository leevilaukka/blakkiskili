// The morning after: rating how a night felt, and what the ratings say (lib/hangover.ts). Only the
// person sees them; the home page asks about last night (GET /api/hangovers/prompt), and nothing
// is ever sent to them unasked.

import { hangoverLimit, INSIGHT_MIN_NIGHTS, isNightKey, ratingAverages } from "../../lib/hangover.ts";
import type { NightView } from "../../services/hangovers.ts";
import type { HangoverNight, HangoverPrompt, HangoverRatings, HangoverView } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, Route, Routes, UserCtx } from "./context.ts";
import { user } from "./guards.ts";
import { rateNightRequest } from "../schemas.ts";

const toNight = (n: NightView): HangoverNight => ({
  night: n.night.key,
  from: n.night.from,
  to: n.night.to,
  drinks: n.drinks,
  standardDrinks: n.standardDrinks,
  peak: n.peak,
  rating: n.rating,
});

export function hangoverRoutes({ services }: Api): Routes {
  const { hangovers } = services;

  function view(c: UserCtx) {
    const nights = hangovers.nights(c.user);
    const rated = nights.flatMap((n) => (n.rating === null || n.drinks === 0 ? [] : [{ rating: n.rating, peak: n.peak, standardDrinks: n.standardDrinks }]));
    return json({
      nights: nights.map(toNight),
      rated: rated.length,
      needed: INSIGHT_MIN_NIGHTS,
      limits: {
        standardDrinks: hangoverLimit(rated, (n) => n.standardDrinks, 1),
        peak: hangoverLimit(rated, (n) => n.peak, 0.1),
      },
      averages: ratingAverages(rated),
    } satisfies HangoverView);
  }

  const withNight = (h: (c: UserCtx, night: string) => Response | Promise<Response>): Route => 
    user((c) => {
      const night = c.param("night", /^\d{4}-\d{2}-\d{2}$/)
      return night && isNightKey(night) ? h(c, night) : fail(404, "not_found");
    })

  return {
    "/api/hangovers": { GET: user(view) },
    // Only the ratings (the logbook shows each night's): no night's numbers worked out.
    "/api/hangovers/ratings": {
      GET: user((c) => json({ ratings: Object.fromEntries(hangovers.ratings(c.user.id).map((r) => [r.night, r.rating])) } satisfies HangoverRatings)),
    },
    "/api/hangovers/prompt": {
      GET: user((c) => {
        const p = hangovers.prompt(c.user);
        return json({ prompt: p ? toNight(p) : null } satisfies HangoverPrompt);
      }),
    },
    "/api/hangovers/:night": {
      PUT: withNight(async (c, night) => {
        const data = await c.parse(rateNightRequest);
        if (!data) return fail(400, "bad_request");
        return hangovers.rate(c.user.id, night, data.rating) ? json({ ok: true }) : fail(422, "invalid_time");
      }),
      DELETE: withNight(async (c, night) => hangovers.remove(c.user.id, night) ? json({ ok: true }) : fail(404, "not_found")),
    },
  };
}
