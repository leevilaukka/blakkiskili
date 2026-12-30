// Mixed drinks: built from parts on the website, saved per account, logged with POST /api/drinks
// (kind "mix") like a favourite. Only their maker sees them.

import { checkMix, MAX_MIXES } from "../../lib/mix.ts";
import { toStandardDrinks } from "../../lib/units.ts";
import type { Mix } from "../../services/mixes.ts";
import type { Services } from "../../services/index.ts";
import type { MixItem, Mixes } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, Routes, UserCtx } from "./context.ts";
import { user } from "./guards.ts";

export const toMixItem = (m: Mix): MixItem => ({
  id: m.id,
  name: m.name,
  parts: m.parts,
  cl: m.cl,
  standardDrinks: toStandardDrinks(m.alcoholMg / 1000),
  kcal: m.kcal,
});

/** An account's mixed drinks, as GET /api/mixes answers them. */
export const mixesOf = (services: Services, userId: string): Mixes => ({ mixes: services.mixes.list(userId).map(toMixItem), max: MAX_MIXES });

export function mixRoutes({ services }: Api): Routes {
  const { mixes } = services;
  const answer = (userId: string, saved?: number) => json({ ...mixesOf(services, userId), ...(saved ? { saved } : {}) } satisfies Mixes);

  async function save(c: UserCtx, id?: number) {
    const recipe = checkMix(await c.body());
    if (typeof recipe === "string") return fail(recipe === "invalid_mix" ? 400 : 422, recipe);
    const r = mixes.save(c.user.id, recipe, id);
    if (r.result === "full") return fail(409, "mixes_full");
    if (r.result === "not_found") return fail(404, "not_found");
    return answer(c.user.id, r.mix.id);
  }

  const idOf = (c: Ctx) => {
    const id = c.param("id", /^\d{1,15}$/);
    return id ? Number(id) : null;
  };

  return {
    "/api/mixes": {
      GET: user((c) => answer(c.user.id)),
      POST: user((c) => save(c)),
    },
    "/api/mixes/:id": {
      PUT: user((c) => {
        const id = idOf(c);
        return id === null ? fail(404, "not_found") : save(c, id);
      }),
      DELETE: user((c) => {
        const id = idOf(c);
        return id !== null && mixes.remove(c.user.id, id) ? answer(c.user.id) : fail(404, "not_found");
      }),
    },
  };
}
