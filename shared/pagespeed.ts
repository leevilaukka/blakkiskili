// How fast the site is for real visitors (web/src/lib/app/pagespeed.ts measures, services/stats.ts
// counts, /admin shows): the three Core Web Vitals, sorted into the steps below. Only a day's
// count per step is stored, never one visit's numbers.

/** What is measured, and the page each belongs to: the one the visit began on. */
export const SPEED_PAGES = ["/", "/login", "/log", "/logbook", "/groups", "/groups/[id]", "other"] as const;
export type SpeedPage = (typeof SPEED_PAGES)[number];
/** By the window's width, as the site's own layout: the tab bar's (under 40rem) or wider. */
export const SPEED_DEVICES = ["phone", "wide"] as const;
export type SpeedDevice = (typeof SPEED_DEVICES)[number];

/**
 * lcp: when the largest thing was drawn, ms from the start. inp: how long the page took to answer
 * the slowest taps, ms. cls: how much it jumped about, in thousandths (the usual score 0.1 is 100).
 */
export const SPEED_METRICS = ["lcp", "inp", "cls"] as const;
export type SpeedMetric = (typeof SPEED_METRICS)[number];

/**
 * The upper ends of the steps each is counted in, and `SPEED_OVER` past the last. "Good" is
 * the Core Web Vitals' own limit and must be one of them.
 */
export const SPEED_STEPS: Record<SpeedMetric, { good: number; edges: readonly number[] }> = {
  lcp: { good: 2500, edges: [500, 1000, 1500, 2000, 2500, 3000, 4000, 6000, 10_000] },
  inp: { good: 200, edges: [50, 100, 150, 200, 300, 500, 1000, 2000] },
  cls: { good: 100, edges: [10, 25, 50, 100, 150, 250, 500] },
};
/** The step for anything over the last edge, above every edge. */
export const SPEED_OVER = 1_000_000;

/** The step a value is counted in, by its upper end. */
export const speedStep = (metric: SpeedMetric, value: number): number => SPEED_STEPS[metric].edges.find((edge) => value <= edge) ?? SPEED_OVER;

/** POST /api/page-speed: one page load's numbers, those the browser could measure. */
export type PageSpeedRequest = { page: SpeedPage; device: SpeedDevice } & Partial<Record<SpeedMetric, number>>;

/** /admin: one page, window and metric over the last 30 days. */
export interface AdminPageSpeed {
  page: SpeedPage;
  device: SpeedDevice;
  metric: SpeedMetric;
  /** How many loads were measured. */
  uses: number;
  /** 75 in a hundred were at most this (a step's upper end), or null: over the last one. */
  p75: number | null;
  /** The share within the "good" limit, 0–1. */
  good: number;
}
