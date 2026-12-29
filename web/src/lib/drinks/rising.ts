// Whether the estimate is still going up, for the home page: right after a drink is logged it is
// 0,00, as nothing has been absorbed yet, which looks as if the drink hadn't counted. The top comes
// from the forecast the chart beside it draws (every quarter hour), so the two never disagree.
// Pure: test/rising.test.ts.

import type { ChartData } from "#shared/api.ts";

/** A rise smaller than this isn't worth telling (‰). */
export const MIN_RISE = 0.01;

/** The highest the estimate still gets without more drinks, and when; null once it no longer rises. */
export function stillRising(chart: Pick<ChartData, "now" | "lines">, permille: number): { peak: number; at: number } | null {
  let top: { peak: number; at: number } | null = null;
  for (const [at, v] of chart.lines[0]?.points ?? []) if (at > chart.now && v > (top?.peak ?? 0)) top = { peak: v, at };
  return top && top.peak - permille >= MIN_RISE ? top : null;
}
