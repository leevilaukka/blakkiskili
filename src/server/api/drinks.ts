// Logging drinks, the logbook, undo and delete.

import { findPreset, presetName } from "../../lib/catalog.ts";
import { currentLocale } from "../../i18n.ts";
import { plainText } from "../../chartimage.ts";
import { S } from "../../strings.ts";
import { buildChartData } from "../../lib/chart.ts";
import { alcoholMgFromClPercent, HOUR_MS, isAlcoholAmountOutOfLimits, MINUTE_MS, toStandardDrinks } from "../../lib/units.ts";
import { MAX_SESSION_CHART_MS, movedTime, sessionSpan } from "../../lib/nights.ts";
import { chartLabel } from "../../services/accounts.ts";
import { EBAC_WINDOW_MS, type Drink, type DrinkCursor, type DrinkFilter } from "../../services/drinks.ts";
import type { Services } from "../../services/index.ts";
import type { DrinkLog, LogDrinkRequest } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { AccountCtx, Api, Routes, UserCtx } from "./context.ts";
import { user } from "./guards.ts";
import { logDrinkRequest, moveDrinkRequest } from "../schemas.ts";
import { outboxTag, toItem } from "./views.ts";
import { servingDrink } from "./products.ts";
import { chartImage, personalChartSource, type ChartSource } from "../../chartimage.ts";
import { asDownloadLink } from "./downloads.ts";
import { shareChart } from "./telegramshare.ts";

/**
 * A chart as a PNG to share (the home and group pages' share button): what /kuvaaja sends, drawn
 * for whoever asks and never cached. 404 nothing_to_draw when nobody has drunk lately.
 */
export async function chartPicture(api: Api, c: AccountCtx, source: ChartSource): Promise<Response> {
  if (api.limits.chartImage.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
  const image = await chartImage(source, api.services.deps.now(), 0);
  if (!image) return fail(404, "nothing_to_draw");
  return new Response(image.png, { headers: { "content-type": "image/png", "cache-control": "private, no-store", "content-disposition": 'inline; filename="kuvaaja.png"' } });
}

const LOG_PAGE = 100;
const LOG_PAGE_MAX = 200;
/** How far back a forgotten drink may be dated (the estimate only looks 3 days back anyway). */
const MAX_BACKDATE_MS = 7 * 24 * HOUR_MS;

/** So much of so strong a drink, called `name` or by its size, or the answer why not. */
export function customDrink(cl: number, percent: number, name?: string): Pick<Drink, "alcoholMg" | "description"> | Response {
  if (!Number.isFinite(cl) || cl <= 0 || cl > 250 || !Number.isFinite(percent) || percent <= 0 || percent >= 100) return fail(422, "invalid_amount");
  const alcoholMg = alcoholMgFromClPercent(cl, percent);
  if (isAlcoholAmountOutOfLimits(alcoholMg)) return fail(422, "too_much");
  return { alcoholMg, description: name ?? plainText(S.juo.oma.description, { cl: String(cl), vol: String(percent) }) };
}

/** Logs a `customDrink`, or answers why not. */
export function addCustom({ drinks }: Services, id: string, cl: number, percent: number, { at, name }: { at?: number; name?: string } = {}): Drink | Response {
  const drink = customDrink(cl, percent, name);
  return drink instanceof Response ? drink : drinks.add(id, drink.alcoholMg, drink.description, { at });
}

/**
 * Logs a drink with what any request for one may carry, or answers why not. `key`: the same drink
 * sent again (the site's offline outbox, a script's retry) is the one already logged, `created` false.
 * `at`: when it was drunk, by default now.
 */
export function logOnce({ drinks, deps }: Services, id: string, { key, at }: { key?: string; at?: number }, add: (at?: number) => Drink | Response): { drink: Drink; created: boolean } | Response {
  if (key) {
    // Also when it was logged more than a week ago and only the answer comes this late.
    const logged = drinks.byKey(id, key);
    if (logged) return { drink: logged, created: false };
    // Logged once and deleted since, or taken back before it got here: not again.
    if (drinks.wasDeleted(id, key)) return fail(410, "taken_back");
  }
  // A forgotten drink: at most a week back, never ahead of the clock.
  const t = deps.now();
  if (at !== undefined && (!Number.isSafeInteger(at) || at < t - MAX_BACKDATE_MS || at > t + MINUTE_MS)) return fail(422, "invalid_time");
  // Nothing awaited since the lookup above: no other request in between. In one transaction: a drink left
  // without its key (a crash, a full disk) would be logged again when it is sent again.
  return deps.db.transaction(() => {
    const drink = add(at === undefined ? undefined : Math.min(at, t));
    if (drink instanceof Response) return drink;
    if (key) drinks.setKey(id, drink.id, key);
    return { drink, created: true };
  })();
}

/** Logs what the request asks for to the account, or answers why not. Also the Discord Activity's (activitydrinks.ts). */
export function addDrink(services: Services, id: string, r: LogDrinkRequest, at?: number): Drink | Response {
  const { drinks, favorites, mixes } = services;
  switch (r.kind) {
    case "preset": {
      const preset = typeof r.id === "string" ? findPreset(r.id) : undefined;
      if (!preset) return fail(404, "unknown_preset");
      // In the account's language, as the bots store it (the request runs in it, guards.ts).
      return drinks.add(id, preset.mg, presetName(preset, currentLocale()), { at, kcal: preset.kcal });
    }
    case "product": {
      const s = typeof r.productId === "string" && typeof r.serving === "string" ? servingDrink(services, r.productId, r.serving) : null;
      if (!s) return fail(404, "unknown_product");
      services.stats.recordFeature("search", "web", "chosen"); // a search result was picked
      return drinks.add(id, s.alcoholMg, s.description, { at, productId: s.productId, kcal: s.kcal });
    }
    case "custom": {
      const { cl, percent } = r;
      if (typeof cl !== "number" || typeof percent !== "number") return fail(400, "bad_request");
      return addCustom(services, id, cl, percent, { at });
    }
    case "repeat": {
      const last = drinks.last(id);
      if (!last) return fail(404, "nothing_to_repeat");
      return drinks.add(id, last.alcoholMg, last.description, { at, productId: last.productId, kcal: last.kcal });
    }
    case "favorite": {
      const fav = typeof r.id === "number" ? favorites.get(id, r.id) : null;
      if (!fav) return fail(404, "not_found");
      return drinks.add(id, fav.alcoholMg, fav.description, { at, productId: fav.productId, kcal: fav.kcal });
    }
    case "mix": {
      const mix = typeof r.id === "number" && Number.isSafeInteger(r.id) ? mixes.get(id, r.id) : null;
      if (!mix) return fail(404, "not_found");
      return drinks.add(id, mix.alcoholMg, mix.name, { at, kcal: mix.kcal });
    }
    case "again": {
      const drink = typeof r.drinkId === "number" && Number.isSafeInteger(r.drinkId) ? drinks.get(id, r.drinkId) : null;
      if (!drink) return fail(404, "not_found");
      return drinks.add(id, drink.alcoholMg, drink.description, { at, productId: drink.productId, kcal: drink.kcal });
    }
    default:
      return fail(400, "bad_request");
  }
}

export function drinkRoutes(api: Api): Routes {
  const { services } = api;
  const { drinks } = services;
  const ownChart = (c: UserCtx) => chartPicture(api, c, personalChartSource(services, c.user));

  return {
    "/api/drinks": { GET: user(logbook), POST: user(logDrink) },

    // The account's own chart as a picture to share; a POST answers a link to it for Telegram's
    // downloader (api/downloads.ts), and /api/chart/share prepares it as a Telegram message.
    "/api/chart.png": {
      GET: user(ownChart),
      POST: user(asDownloadLink(ownChart)),
    },
    "/api/chart/share": { POST: user((c) => shareChart(api, c, personalChartSource(services, c.user))) },

    // What "repeat" would log (the last drink of any time, not only this session).
    "/api/drinks/last": {
      GET: user((c) => {
        const last = drinks.last(c.user.id);
        return json({ drink: last ? toItem(last) : null });
      }),
    },

    // The estimate over one past drinking session (from its first to its last drink).
    "/api/drinks/chart": { GET: user(sessionChart) },

    "/api/drinks/undo": {
      POST: user((c) => {
        const undone = drinks.undoLast(c.user.id);
        return undone ? json(toItem(undone)) : fail(404, "nothing_to_undo");
      }),
    },

    // The outbox's drink taken back before its answer came (web/src/lib/drinks/outbox-core.ts): it may have
    // been logged or not, and both are fine.
    "/api/drinks/key/:key": {
      DELETE: user((c) => {
        const key = c.param("key", /^[A-Za-z0-9_-]{16,64}$/);
        if (!key) return fail(404, "not_found");
        const owner = c.url.searchParams.get("owner");
        if (owner && owner !== outboxTag(c.user.id)) return fail(409, "other_account");
        return json({ ok: true, deleted: drinks.deleteByKey(c.user.id, key) });
      }),
    },

    "/api/drinks/:id": {
      // Another time for a drink logged at the wrong one.
      PATCH: user(async (c) => {
        const id = c.param("id", /^\d{1,15}$/);
        const r = await c.parse(moveDrinkRequest);
        if (!r) return fail(400, "bad_request");
        const at = movedTime(r.at, services.deps.now());
        if (at === null) return fail(422, "invalid_drink_time");
        const moved = id ? drinks.move(c.user.id, Number(id), at) : null;
        return moved ? json(toItem(moved)) : fail(404, "not_found");
      }),
      DELETE: user((c) => {
        const id = c.param("id", /^\d{1,15}$/);
        return id && drinks.delete(c.user.id, Number(id)) ? json({ ok: true }) : fail(404, "not_found");
      }),
    },
  };

  async function logDrink(c: UserCtx) {
    const r = await c.parse(logDrinkRequest);
    if (!r) return fail(400, "bad_request");
    const id = c.user.id;
    if (r.owner !== undefined && r.owner !== outboxTag(id)) return fail(409, "other_account");
    const logged = logOnce(services, id, r, (at) => addDrink(services, id, r, at));
    return logged instanceof Response ? logged : json(toItem(logged.drink), logged.created ? 201 : 200);
  }

  /** A session's curve: from an hour before the first drink until the estimate is long gone (at most 12 h after the last), never past now. */
  function sessionChart(c: UserCtx) {
    const num = (name: string) => {
      const v = c.url.searchParams.get(name) ?? "";
      return /^\d{1,15}$/.test(v) ? Number(v) : null;
    };
    const first = num("from");
    const last = num("to");
    if (first === null || last === null || last < first || last - first > MAX_SESSION_CHART_MS) return fail(400, "bad_request");
    const t = services.deps.now();
    const body = c.user;
    const history = sessionSpan(first, last, t);
    const samples = drinks.since(body.id, first - EBAC_WINDOW_MS).filter((d) => d.createdAt <= history.to);
    return json(buildChartData([{ id: body.id, name: chartLabel(body), body, drinks: samples }], t, history));
  }

  /** The logbook. Bad parameters are a 400: the site never sends them. */
  function logbook(c: UserCtx) {
    const params = c.url.searchParams;
    const time = (name: string): number | undefined | null => {
      const v = params.get(name);
      if (v === null || v === "") return undefined;
      const n = Number(v);
      return /^\d{1,15}$/.test(v) && Number.isSafeInteger(n) ? n : null;
    };
    const from = time("from");
    const to = time("to");
    const limitParam = time("limit");
    if (from === null || to === null || limitParam === null) return fail(400, "bad_request");
    const limit = Math.min(Math.max(limitParam ?? LOG_PAGE, 1), LOG_PAGE_MAX);
    let before: DrinkCursor | undefined;
    const b = params.get("before");
    if (b) {
      const m = /^(\d{1,15})\.(\d{1,15})$/.exec(b);
      if (!m) return fail(400, "bad_request");
      before = { at: Number(m[1]), id: Number(m[2]) };
    }
    const filter: DrinkFilter = { from, to, q: (params.get("q") ?? "").slice(0, 80).trim() || undefined };
    // One extra row tells whether there is another page.
    const rows = drinks.page(c.user.id, filter, limit + 1, before);
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const t = drinks.totals(c.user.id, filter);
    const log: DrinkLog = {
      drinks: page.map(toItem),
      nights: drinks.nights(c.user, page),
      totals: {
        count: t.count,
        standardDrinks: toStandardDrinks(t.alcoholMg / 1000),
        kcal: t.energy.kcal,
        unknownKcal: t.energy.unknown,
        sessions: t.sessions,
      },
      next: more && last ? `${last.createdAt}.${last.id}` : null,
    };
    return json(log);
  }
}
