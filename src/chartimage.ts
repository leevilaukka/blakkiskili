// The /kuvaaja chart as a PNG, shared by the Telegram bot, the Discord bot and the website (its
// share button): yourself, or a group's members who have drunk lately. No grammY here, so the
// website's API can use it.

import { buildPermilleChart, type ChartSeries } from "./lib/chart.ts";
import { svgToPng } from "./lib/render.ts";
import { fmt } from "./lib/format.ts";
import { chartLabel, type Profile } from "./services/accounts.ts";
import { EBAC_WINDOW_MS } from "./services/drinks.ts";
import type { Services } from "./services/index.ts";
import { S } from "./strings.ts";

/** The people on a /kuvaaja chart: yourself in private, the chat's members in a group. */
export interface ChartSource {
  series: ChartSeries[];
  name: string;
  named: boolean; // a group: always show names
}

/** /kuvaaja in private: the account's own line. */
export function personalChartSource(services: Services, p: Profile): ChartSource {
  const now = services.deps.now();
  return { series: [{ id: p.id, name: chartLabel(p), body: p, drinks: services.drinks.since(p.id, now - EBAC_WINDOW_MS) }], name: p.name, named: false };
}

/** /kuvaaja in a group: the members who have drunk lately. */
export function groupChartSource(services: Services, groupId: string, title: string): ChartSource {
  const series = services.groups.historiesOf(groupId).map((m) => ({ id: m.userId, name: chartLabel(m), body: m.body, drinks: m.drinks }));
  return { series, name: title, named: true };
}

/** One page of the chart as a PNG, or null when there is nothing to draw. */
export function chartImage(source: ChartSource | null, now: number, page: number) {
  if (!source) return null;
  const result = buildPermilleChart({ title: source.name ? `Promillekuvaaja feat. ${source.name}` : "Promillekuvaaja", series: source.series, now, page, named: source.named });
  if (!result) return null;
  return { png: svgToPng(result.svg), caption: fmt(S.commands.kuvaaja_title, { name: source.name }), page: result.page, pages: result.pages, label: result.label };
}
