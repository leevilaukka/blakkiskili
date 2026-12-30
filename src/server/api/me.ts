// The signed-in person: their settings, dashboard and its live updates.

import { isGender, isValidHeight, isValidWeight, webName } from "../../services/accounts.ts";
import { isLocale } from "../../i18n.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { user, whileSuspended } from "./guards.ts";
import { favoritesOf } from "./favorites.ts";
import { mixesOf } from "./mixes.ts";
import { toItem, toMe } from "./views.ts";
import { EBAC_WINDOW_MS } from "../../services/drinks.ts";
import type { OfflineCopy } from "../../../shared/api.ts";

export function meRoutes({ services, views, live, opts, spotifyFor }: Api): Routes {
  const hasTelegram = (accountId: string) => services.identities.find(accountId, "telegram") !== null;
  const restrictions = (accountId: string) => services.restrictions.forAccount(accountId);
  /** In the Spotify test: the group page then offers its screen. Left out for everyone else. */
  const extras = (accountId: string) => (spotifyFor(accountId) ? { music: true as const } : {});
  return {
    "/api/me": {
      // Also when suspended: it tells the site so.
      GET: user(whileSuspended((c) => json({ ...toMe(c.user, c.admin, hasTelegram(c.user.id), restrictions(c.user.id), services.identities.followable(c.user.id), services.oldDrinks.get(c.user.id)), ...extras(c.user.id) }))),

      PATCH: user(async (c) => {
        const data = await c.body();
        if (!data) return fail(400, "bad_request");
        const { chartName, weight, height, gender } = data;
        const telegram = hasTelegram(c.user.id);
        // Validate everything first so a bad field doesn't leave a half-applied update.
        // The name: `nameFollows` a chat login's, or null with a typed `name`. A `name` alone counts as
        // typed only if it changed: older pages send it with every save.
        const name = data.name === undefined ? undefined : webName(data.name);
        const follows = data.nameFollows;
        if (follows !== undefined && follows !== null && follows !== "telegram" && follows !== "discord") return fail(422, "bad_request");
        if (follows && !services.identities.names(c.user.id, follows)) return fail(409, "login_name_unknown");
        if (follows === null && name === undefined) return fail(422, "invalid_user_name");
        if (name === null) return fail(422, "invalid_user_name");
        if (chartName !== undefined && chartName !== "full" && chartName !== "username") return fail(422, "invalid_chart_name");
        if (weight !== undefined && !(typeof weight === "number" && isValidWeight(weight))) return fail(422, "invalid_weight");
        if (height !== undefined && !(typeof height === "number" && isValidHeight(height))) return fail(422, "invalid_height");
        if (gender !== undefined && !(typeof gender === "string" && isGender(gender))) return fail(422, "invalid_gender");
        if (data.locale !== undefined && !isLocale(data.locale)) return fail(422, "invalid_locale");
        const { announcementMessages } = data;
        if (announcementMessages !== undefined && typeof announcementMessages !== "boolean") return fail(422, "bad_request");
        const id = c.user.id;
        services.deps.db.transaction(() => {
          // A typed name replaces the full name too, which charts would otherwise go on showing.
          if (follows) services.identities.followNames(id, follows);
          else if (name !== undefined && (name !== c.user.name || (follows === null && c.user.nameFollows !== null))) services.accounts.updateName(id, name, null);
          if (chartName !== undefined) services.accounts.updateChartName(id, chartName as "full" | "username");
          if (weight !== undefined) services.accounts.updateWeight(id, weight as number);
          if (height !== undefined) services.accounts.updateHeight(id, height as number);
          if (gender !== undefined) services.accounts.updateGender(id, gender as "mies" | "nainen");
          if (isLocale(data.locale)) services.accounts.setLocale(id, data.locale);
          if (typeof announcementMessages === "boolean") services.accounts.setAnnouncementMessages(id, announcementMessages);
        })();
        // The bot's "/" menu in the person's chat follows (in the background; checked at their next message).
        const contact = isLocale(data.locale) ? services.identities.contacts(id).find((x) => x.platform === "telegram") : undefined;
        if (contact && isLocale(data.locale)) void opts.telegramMenu?.(Number(contact.address), data.locale);
        return json({ ...toMe(services.accounts.get(id)!, c.admin, telegram, restrictions(id), services.identities.followable(id), services.oldDrinks.get(id)), ...extras(id) });
      }),
    },

    "/api/dashboard": {
      GET: user((c) => json(views.dashboard(c.user))),
    },

    // What the browser keeps so that the site opens, logs and estimates without a connection
    // (web/src/lib/offline/). Not for a suspended account.
    "/api/offline": {
      GET: user((c) => {
        const { id } = c.user;
        const last = services.drinks.last(id);
        return json({
          at: services.deps.now(),
          me: { ...toMe(c.user, c.admin, hasTelegram(id), restrictions(id), [], services.oldDrinks.get(id)), ...extras(id) },
          chartId: id,
          model: [...(c.user.model ?? [])],
          drinks: services.drinks.since(id, services.deps.now() - EBAC_WINDOW_MS).map(toItem),
          last: last && toItem(last),
          favorites: favoritesOf(services, id),
          mixes: mixesOf(services, id),
        } satisfies OfflineCopy);
      }),
    },

    "/api/events": {
      GET: user((c) => live.stream(c, `u:${c.user.id}`, c.user.id)),
    },
  };
}
