// Logging drinks from the Discord Activity (web/src/lib/components/ActivityDrinks.svelte). The Activity's
// token (api/discord.ts) was made for one Discord user, so with it that person may see their own
// quick drinks, log one and take it back. Nothing else of the account: no logbook, body data or
// settings, and an ordinary screen link can do none of this.

import type { ActivityDrinkItem, ActivityDrinkRequest, ActivityDrinks, ActivityLogged } from "../../../shared/api.ts";
import { DEFAULT_LOCALE, withLocale } from "../../i18n.ts";
import { estimateFor } from "../../lib/bac.ts";
import { MINUTE_MS } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import { EBAC_WINDOW_MS, type Drink } from "../../services/drinks.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, Handler, Routes } from "./context.ts";
import { addDrink } from "./drinks.ts";
import { toFavoriteItem } from "./favorites.ts";
import { fromActivity, limitByIp } from "./guards.ts";
import { toItem } from "./views.ts";

// Without the product: the popup shows no photos, and its answers hold only what it shows.
const activityItem = (d: Drink): ActivityDrinkItem => {
  const { productId: _, ...item } = toItem(d);
  return item;
};

/** Only a drink logged this recently can be taken back: the token is no way into the logbook. */
export const ACTIVITY_UNDO_MS = 15 * MINUTE_MS;

const KINDS: ReadonlySet<unknown> = new Set(["preset", "custom", "repeat", "favorite"] satisfies ActivityDrinkRequest["kind"][]);

export function activityDrinkRoutes({ services, limits, now }: Api): Routes {
  const { accounts, drinks, favorites, groups, screens } = services;

  type Viewer = { groupId: string; profile: Profile | null };

  /** The Activity token's holder, and their account if they have one. */
  const viewer =
    (h: (c: Ctx, v: Viewer) => Response | Promise<Response>): Handler =>
    (c) => {
      const bearer = /^Bearer ([A-Za-z0-9_-]{1,200})$/.exec(c.req.headers.get("authorization") ?? "")?.[1];
      const found = bearer ? screens.activityViewer(bearer) : null;
      if (!found) return limitByIp("api", "screen:")(() => fail(401, "unauthorized"))(c);
      const profile = accounts.byIdentity(found.identityId);
      if (profile && services.restrictions.blocking(profile.id, "all")) return fail(403, "suspended");
      // Per account, as everywhere; a new token doesn't start a new budget.
      if (limits.api.hit(profile?.id ?? `activity-drinks:${found.identityId}`) !== "ok") return fail(429, "rate_limited");
      if (profile) accounts.touch(profile.id);
      // In the account's language, as a signed-in request (guards.ts `user`): a preset is saved by its name in it.
      const viewer = { groupId: found.groupId, profile };
      return profile ? withLocale(profile.locale ?? DEFAULT_LOCALE, () => h(c, viewer)) : h(c, viewer);
    };

  function state({ groupId, profile }: Viewer): ActivityDrinks {
    if (!profile) return { account: false };
    const t = now();
    const last = drinks.last(profile.id);
    return {
      account: true,
      member: groups.memberIds(groupId).includes(profile.id),
      permille: estimateFor(profile, drinks.since(profile.id, t - EBAC_WINDOW_MS), t).permilles,
      favorites: favorites.list(profile.id).map((f) => {
        const { productId: _, ...item } = toFavoriteItem(f);
        return item;
      }),
      last: last ? activityItem(last) : null,
    };
  }

  return {
    "/api/discord/activity/drinks": {
      GET: viewer((_c, v) => json(state(v))),
      POST: fromActivity(
        viewer(async (c, v) => {
          if (!v.profile) return fail(404, "no_account");
          const data = await c.body();
          // No catalogue products and no backdating from here.
          if (!data || !KINDS.has(data.kind) || data.at !== undefined) return fail(400, "bad_request");
          const added = addDrink(services, v.profile.id, data as unknown as ActivityDrinkRequest);
          if (added instanceof Response) return added;
          return json({ drink: activityItem(added), state: state(v) } satisfies ActivityLogged, 201);
        }),
      ),
    },

    "/api/discord/activity/drinks/:id": {
      DELETE: fromActivity(
        viewer((c, v) => {
          const id = c.param("id", /^\d{1,15}$/);
          const drink = v.profile && id ? drinks.get(v.profile.id, Number(id)) : null;
          if (!v.profile || !drink) return fail(404, "not_found");
          if (drink.createdAt < now() - ACTIVITY_UNDO_MS) return fail(409, "too_old");
          drinks.delete(v.profile.id, drink.id);
          return json(state(v));
        }),
      ),
    },
  };
}
