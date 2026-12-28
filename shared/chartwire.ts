// The live streams' small form of a chart. A group's page and the screens get the whole chart on
// every push, and as ChartData each point carries its own 13-digit time: most of what was sent. All
// lines share the same times (every 15 minutes from `from` to `to`, plus `now`), so here a line is
// only its values, in thousandths of a permille, without the zeros at its ends.
//
// A page asks for it with ?chart=packed and reads it with readView. Without that the server sends
// ChartData as it is, for pages and Cast receivers opened before this existed.

import type { ChartData, ChartLine } from "./api.ts";

/** Between two of a chart's times. */
export const STEP_MS = 15 * 60_000;

export interface PackedLine extends Omit<ChartLine, "points"> {
  /** Which of the chart's times the first value is at; before it and after the last, zero. */
  at: number;
  v: number[];
}

export interface PackedChart extends Omit<ChartData, "lines"> {
  packed: PackedLine[];
}

/** The times of every line's points (lib/chart.ts samples at the same ones). */
export function chartTimes({ from, to, now }: Pick<ChartData, "from" | "to" | "now">): number[] {
  const times: number[] = [];
  for (let t = from; t <= to; t += STEP_MS) times.push(t);
  if (!times.includes(now)) times.push(now);
  return times.sort((a, b) => a - b);
}

export function packChart({ lines, ...rest }: ChartData): PackedChart {
  return {
    ...rest,
    packed: lines.map(({ points, ...line }) => {
      const v = points.map((p) => Math.round(p[1] * 1000));
      let at = 0;
      let end = v.length;
      while (at < end && v[at] === 0) at += 1;
      while (end > at && v[end - 1] === 0) end -= 1;
      return { ...line, at, v: v.slice(at, end) };
    }),
  };
}

export function unpackChart({ packed, ...rest }: PackedChart): ChartData {
  const times = chartTimes(rest);
  return {
    ...rest,
    lines: packed.map(({ at, v, ...line }) => ({ ...line, points: times.map((t, i): [number, number] => [t, (v[i - at] ?? 0) / 1000]) })),
  };
}

/** A stream's "update" data as the view it is, whichever form its chart came in. */
export function readView<T extends { chart: ChartData }>(json: string): T {
  const view = JSON.parse(json) as Omit<T, "chart"> & { chart: ChartData | PackedChart };
  return { ...view, chart: "packed" in view.chart ? unpackChart(view.chart) : view.chart } as T;
}
