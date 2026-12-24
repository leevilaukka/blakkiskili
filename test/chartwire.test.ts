import { describe, expect, test } from "bun:test";
import { packChart, readView, unpackChart } from "../shared/chartwire.ts";
import { buildChartData, type ChartSeries } from "../src/lib/chart.ts";
import { HOUR_MS } from "../src/lib/units.ts";

const NOW = Date.UTC(2026, 11, 24, 20, 7, 31);
const person = (id: string, hoursAgo: number[]): ChartSeries => ({
  id,
  name: `nimi ${id}`,
  body: { weight: 70, height: 175, gender: "mies" } as ChartSeries["body"],
  drinks: hoursAgo.map((h) => ({ alcoholMg: 14_000, createdAt: NOW - h * HOUR_MS })).sort((a, b) => a.createdAt - b.createdAt) as ChartSeries["drinks"],
});
const series = [person("a", [3, 2, 1, 0.2]), person("b", [23.9, 23, 22]), person("c", [0.1]), person("d", [])];

describe("packed charts", () => {
  test("come back exactly as they were: every point, time and name", () => {
    for (const now of [NOW, NOW - (NOW % HOUR_MS), NOW - (NOW % HOUR_MS) + 15 * 60_000]) {
      const chart = buildChartData(series, now);
      expect(chart.lines.length).toBeGreaterThanOrEqual(2);
      expect(unpackChart(JSON.parse(JSON.stringify(packChart(chart))))).toEqual(chart);
    }
    const night = buildChartData(series, NOW, { from: NOW - 5 * HOUR_MS, to: NOW - HOUR_MS });
    expect(night.history).toBe(true);
    expect(unpackChart(packChart(night))).toEqual(night);
    expect(unpackChart(packChart(buildChartData([], NOW))).lines).toEqual([]);
  });

  test("are a fraction of the size", () => {
    const chart = buildChartData(series, NOW);
    expect(JSON.stringify(packChart(chart)).length * 4).toBeLessThan(JSON.stringify(chart).length);
  });

  test("a view is read in either form, so a new page works with an older server", () => {
    const view = { now: NOW, title: "x", chart: buildChartData(series, NOW) };
    expect(readView<typeof view>(JSON.stringify(view))).toEqual(view);
    expect(readView<typeof view>(JSON.stringify({ ...view, chart: packChart(view.chart) }))).toEqual(view);
  });
});
