// The estimate without a connection: the server's dashboard (src/server/api/views.ts) worked out in the
// browser from the account's kept copy (copy.ts) and the drinks waiting in the outbox, with the
// bot's own code. Pure: test/offline.test.ts compares it with the server's answers.

import { estimateFor, paramsAt, type PersonBody } from "#core/bac.ts";
import { findPreset } from "#core/catalog.ts";
import { buildChartData } from "#core/chart.ts";
import { EBAC_WINDOW_MS, SESSION_GAP_MS } from "#core/nights.ts";
import { alcoholMgFromClPercent, HOUR_MS, STANDARD_DRINK_GRAMS, toStandardDrinks } from "#core/units.ts";
import type { Dashboard, DrinkItem, OfflineCopy } from "#shared/api.ts";
import type { QueuedDrink } from "../drinks/outbox-core.ts";

/** How much alcohol a waiting drink has, or null when this device doesn't know. */
export function waitingMg({ request, standardDrinks }: QueuedDrink): number | null {
  if (request.kind === "preset") return findPreset(request.id)?.mg ?? null;
  if (request.kind === "custom") return alcoholMgFromClPercent(request.cl, request.percent);
  return standardDrinks === undefined ? null : Math.round(standardDrinks * STANDARD_DRINK_GRAMS * 1000);
}

/** A waiting drink as the lists show it. Its id is its time below zero, which no logged drink has. */
function waitingItem(d: QueuedDrink): DrinkItem | null {
  const mg = waitingMg(d);
  if (mg === null) return null;
  const kcal = d.request.kind === "preset" ? (findPreset(d.request.id)?.kcal ?? null) : null;
  return { id: -d.request.at, description: d.label, alcoholMg: mg, standardDrinks: toStandardDrinks(mg / 1000), kcal, createdAt: d.request.at, productId: null };
}

/** The dashboard at `now`. `newer`: drinks the server has told of since the copy was made. */
export function offlineDashboard(copy: OfflineCopy, waiting: readonly QueuedDrink[], now: number, newer: readonly DrinkItem[] = []): Dashboard {
  const { me } = copy;
  const byId = new Map<number, DrinkItem>();
  // `newer` may be an answer of this function, the waiting ones already in it
  for (const d of [...copy.drinks, ...newer.filter((d) => d.id > 0), ...waiting.map(waitingItem)]) {
    if (!d) continue;
    let { id } = d;
    while (id < 0 && byId.has(id)) id--; // two waiting ones of the same millisecond
    byId.set(id, { ...d, id });
  }
  const recent = [...byId.values()].filter((d) => d.createdAt > now - EBAC_WINDOW_MS && d.createdAt <= now).sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);

  // The current session: the latest drinks without a long pause, if it still goes on.
  let first = recent.length;
  for (let next = now; first > 0 && next - recent[first - 1]!.createdAt <= SESSION_GAP_MS; first--) next = recent[first - 1]!.createdAt;
  const drinks = recent.slice(first);

  const body: PersonBody = { weight: me.weight, height: me.height, gender: me.gender, model: copy.model };
  const ebac = estimateFor(body, recent, now);
  const params = paramsAt(copy.model, now);
  return {
    now,
    me,
    permille: ebac.permilles,
    soberAt: ebac.burnHours > 0 ? now + ebac.burnHours * HOUR_MS : null,
    session: {
      drinks,
      standardDrinks: toStandardDrinks(drinks.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
      kcal: drinks.reduce((sum, d) => sum + (d.kcal ?? 0), 0),
      unknownKcal: drinks.filter((d) => d.kcal === null).length,
    },
    chart: buildChartData([{ id: copy.chartId, name: me.chartLabel, body, drinks: recent }], now),
    ...(params ? { calibration: { ...params, since: copy.model.findLast((s) => s.from <= now)!.from } } : {}),
  };
}
