// The /kuvaaja chart as a PNG, shared by the Telegram bot, the Discord bot and the website (its
// share button): yourself, or a group's members who have drunk lately. No grammY here, so the
// website's API can use it.

import { buildPermilleChart, type ChartLabels, type ChartSeries } from "./lib/chart.ts";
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

/** Fills {placeholders} without escaping: for plain text such as the chart's SVG, which escapes it itself. */
export const plainText = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

/** The chart's words in the language of the update being handled (src/i18n.ts). */
export function chartLabels(): ChartLabels {
  const t = S.chart;
  return {
    all: t.all,
    axisPermilles: t.axis_permilles,
    axisTime: t.axis_time,
    now: t.now,
    forecast: t.forecast,
    subtitle: (date, time) => plainText(t.subtitle, { date, time }),
    subtitleRange: (from, to) => plainText(t.subtitle_range, { from, to }),
    at: (date, time) => plainText(t.at, { date, time }),
  };
}

/** One page of the chart as a PNG, or null when there is nothing to draw. */
export async function chartImage(source: ChartSource | null, now: number, page: number) {
  if (!source) return null;
  const title = source.name ? plainText(S.chart.title_of, { name: source.name }) : S.chart.title;
  const result = buildPermilleChart({ title, series: source.series, now, page, named: source.named, labels: chartLabels() });
  if (!result) return null;
  const caption = fmt(S.commands.kuvaaja_title, { name: source.name });
  return { png: await svgToPng(result.svg), caption, page: result.page, pages: result.pages, label: result.label };
}
