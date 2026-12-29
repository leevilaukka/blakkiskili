// The home page's "still rising" line (web/src/lib/drinks/rising.ts), on the chart the server makes.

import { describe, expect, test } from "bun:test";
import { estimateFor } from "../src/lib/bac.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { buildChartData } from "../src/lib/chart.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { stillRising } from "../web/src/lib/drinks/rising.ts";

const body = { weight: 80, height: 180, gender: "mies" } as const;
const now = Date.UTC(2026, 11, 29, 18, 4);
/** One 33 cl beer for each time, given in minutes before now. */
function after(...minutes: number[]) {
  const drinks = minutes.map((m) => ({ alcoholMg: findPreset("b33a")!.mg, createdAt: now - m * MINUTE_MS }));
  const { permilles } = estimateFor(body, drinks, now);
  return { permilles, rising: stillRising(buildChartData([{ id: "a", name: "A", body, drinks }], now), permilles) };
}

describe("whether the estimate still rises", () => {
  test("a drink just logged is at 0,00 and tells where it is going", () => {
    const { permilles, rising } = after(0);
    expect(permilles).toBe(0);
    expect(rising!.peak).toBeGreaterThan(0.15);
    expect(rising!.peak).toBeLessThan(0.19);
    expect(rising!.at).toBeGreaterThan(now);
    expect(rising!.at).toBeLessThan(now + HOUR_MS);
  });

  test("a new drink on top of earlier ones rises from where they are", () => {
    const { permilles, rising } = after(90, 45, 1);
    expect(permilles).toBeGreaterThan(0.1);
    expect(rising!.peak).toBeGreaterThan(permilles);
  });

  test("nothing once it falls, or without drinks", () => {
    expect(after(45).rising).toBeNull();
    expect(after(300).rising).toBeNull();
    expect(after().rising).toBeNull();
  });
});
