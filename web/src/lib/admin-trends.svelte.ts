// What range of time the admin page's trend charts show, and their numbers: one range for all of them,
// so a zoom in one chart moves the rest too. Drawn by AdminTrend.svelte, steered by AdminTrendRange.svelte.

import type { AdminTrends } from "#shared/api.ts";
import { DAY_MS, HOUR_MS } from "#core/units.ts";
import { zoneMidnight } from "#core/format.ts";
import { api, errorText } from "./api.ts";

/** The ready ranges, up to now, by how far back they begin; the last step is the unfinished one. */
export const TREND_PRESETS = { h24: 23 * HOUR_MS, d3: 71 * HOUR_MS, d7: 6 * DAY_MS, d30: 29 * DAY_MS, d90: 89 * DAY_MS, y1: 364 * DAY_MS, all: null } as const;
export type TrendPreset = keyof typeof TREND_PRESETS;
type Range = { preset: TrendPreset } | { from: number; to: number };

/** Zooming in stops here: a few hourly points still make a chart. */
const SHORTEST = 6 * HOUR_MS;

/** "2026-12-24" → when that day begins in Helsinki, or `after` days later. */
function dayStart(iso: string, after = 0): number {
  const [year, month, day] = iso.split("-").map(Number);
  return zoneMidnight(year!, month! - 1, day! + after);
}

export class TrendView {
  data = $state.raw<AdminTrends | null>(null);
  range = $state.raw<Range>({ preset: "d30" });
  /** The ranges zoomed or moved away from, the latest last. */
  past = $state.raw<Range[]>([]);
  busy = $state(false);
  error = $state("");
  private asked = 0;

  /** Fetches the range's numbers, again after Päivitä; the charts show the old ones until then. */
  async load(): Promise<boolean> {
    const mine = ++this.asked;
    const { range } = this;
    const back = "preset" in range ? TREND_PRESETS[range.preset] : null;
    this.busy = true;
    try {
      const data = await api.adminTrends("preset" in range ? (back === null ? {} : { from: Date.now() - back }) : range);
      if (mine !== this.asked) return true;
      this.data = data;
      this.error = "";
      return true;
    } catch (e) {
      if (mine === this.asked) this.error = errorText(e);
      return false;
    } finally {
      if (mine === this.asked) this.busy = false;
    }
  }

  private async show(range: Range, past: Range[]): Promise<void> {
    const before = { range: this.range, past: this.past };
    this.range = range;
    this.past = past;
    // What is chosen always tells what the charts show.
    if (!(await this.load()) && this.range === range) Object.assign(this, before);
  }

  pick(preset: TrendPreset): void {
    void this.show({ preset }, []);
  }

  /**
   * `from` (inclusive) to `to` (exclusive), kept to what there is: nothing after now, nor further back
   * than the first account or what is shown. One too short is widened around its middle.
   */
  zoom(from: number, to: number): void {
    if (!this.data) return;
    const { first, now, from: shown } = this.data;
    const missing = Math.max(0, SHORTEST - (Math.min(to, now) - from));
    const end = Math.min(now, Math.round(to + missing / 2));
    const start = Math.max(Math.min(first, shown, end - SHORTEST), Math.min(Math.round(from), end - SHORTEST));
    void this.show({ from: start, to: end }, [...this.past, this.range]);
  }

  /** As zoom, but what would go past now is taken from further back, so the length stays. */
  private slide(from: number, to: number): void {
    const past = Math.max(0, to - (this.data?.now ?? to));
    this.zoom(from - past, to - past);
  }

  back(): void {
    const before = this.past.at(-1);
    if (before) void this.show(before, this.past.slice(0, -1));
  }

  /** Twice as close, or half as close, to the middle. */
  scale(by: "in" | "out"): void {
    if (!this.data) return;
    const { from } = this.data;
    const to = Math.min(this.data.to, this.data.now);
    const change = ((to - from) / 4) * (by === "in" ? 1 : -2);
    this.slide(from + change, to - change);
  }

  /** One range's length earlier (-1) or later (1). */
  move(by: -1 | 1): void {
    if (!this.data) return;
    const { from, to } = this.data;
    this.slide(from + by * (to - from), to + by * (to - from));
  }

  /** Whole days, both included, in either order. */
  days(a: string, b: string): void {
    const [first, last] = [a, b].toSorted();
    this.zoom(dayStart(first!), dayStart(last!, 1));
  }

  get canZoomIn(): boolean {
    return !!this.data && Math.min(this.data.to, this.data.now) - this.data.from > SHORTEST;
  }
  get atStart(): boolean {
    return !this.data || this.data.from <= this.data.first;
  }
  get atEnd(): boolean {
    return !this.data || this.data.to > this.data.now;
  }
}
