// /kuvaaja: estimated permilles over time as an SVG line chart (rendered to PNG elsewhere).
//
// Design: past solid, 12 h forecast dashed on a light wash, a "nyt" marker, hairline grid,
// one y-axis in ‰. Colours follow the person, not their rank (assignColors), and come from
// shared/colors.ts, the same ones the website's chart uses. Two or more series always get a
// legend with each person's current value (some palette hues are below 3:1, and a big group's
// colours can't all be told apart, so identity and values are never colour-only); when four or
// fewer are still above zero, they also get direct labels at the "now" dot (those at zero don't).

import type { DrinkSample } from "./alcomath.ts";
import { estimateFor, type PersonBody } from "./bac.ts";
import { hhmm, longDate, num, shortDate } from "./format.ts";
import type { ChartData, ChartLine } from "../../shared/api.ts";
import { chartTimes, STEP_MS } from "../../shared/chartwire.ts";
import { FIXED_COLORS, seriesColor } from "../../shared/colors.ts";

export type { ChartData, ChartLine };

const pm = (v: number) => `${v.toFixed(2)}‰`;
import { HOUR_MS } from "./units.ts";
import { sha256Hex } from "./sha256.ts";

export interface ChartSeries {
  id: string; // stable per person: decides the colour slot unless colorKey does
  /** Decides the colour slot instead of id. The website's group boards key by account, as
   * /kuvaaja does, so a person's line is the same colour in both. */
  colorKey?: string;
  name: string;
  /** With the person's calibration factor, if they use their own model. */
  body: PersonBody;
  drinks: readonly DrinkSample[]; // ascending
}

export interface ChartInput {
  title: string;
  series: readonly ChartSeries[];
  now: number;
  named?: boolean; // group chats: show the name even when only one person has drunk
  page?: number; // 0-based. With more than CHART_PAGE_SIZE people, page 0 is the overview of everyone,
  // then the people ranked by peak, CHART_PAGE_SIZE per page.
  /** A past night instead of the last 24 h (/yhteenveto): drawn up to `to` (≤ now), no forecast or
   * "nyt" marker, and the legend gives each person's peak instead of their current value. */
  range?: { from: number; to: number };
  /** The chart's words; Finnish (FINNISH_LABELS) by default. */
  labels?: ChartLabels;
}

/** The words on the chart (the bots pass them in the reader's language, src/chartimage.ts). */
export interface ChartLabels {
  all: string;
  axisPermilles: string;
  axisTime: string;
  now: string;
  forecast: string;
  /** Under the title: when the chart was drawn. */
  subtitle(date: string, time: string): string;
  /** Under the title of a past night: its span, each end from at(). */
  subtitleRange(from: string, to: string): string;
  at(date: string, time: string): string;
}

export const FINNISH_LABELS: ChartLabels = {
  all: "Kaikki",
  axisPermilles: "Promillet",
  axisTime: "Aika",
  now: "nyt",
  forecast: "ennuste",
  subtitle: (date, time) => `Arvioitu veren alkoholipitoisuus · ${date} klo ${time}`,
  subtitleRange: (from, to) => `Arvioitu veren alkoholipitoisuus ${from} – ${to} · luvut ovat huippuja`,
  at: (date, time) => `${date} klo ${time}`,
};

export interface ChartResult {
  svg: string;
  width: number;
  height: number;
  shown: number;
  page: number;
  pages: number; // including the overview
  label: string; // "Kaikki", "2/3" or "" when there is only one page
}

export const CHART_PAGE_SIZE = 10;
const INK = { primary: "#0b0b0b", secondary: "#52514e", muted: "#898781" };
const SURFACE = "#fcfcfb";
const GRID = "#e1e0d9";
const AXIS = "#c3c2b7";
const WASH = "#f0efec";
const FONT = "DejaVu Sans, Noto Sans, Liberation Sans, Arial, sans-serif";

const DIRECT_LABEL_MAX = 4;
const PAST_MS = 24 * HOUR_MS;
const FORECAST_MS = 12 * HOUR_MS;
const MIN_SPAN_MS = 6 * HOUR_MS;
const EPS = 0.005;

const W = 960;
const PAD = 32;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const truncate = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join("") + "…" : s);
const floorHour = (t: number) => t - (t % HOUR_MS);
const ceilHour = (t: number) => (t % HOUR_MS === 0 ? t : floorHour(t) + HOUR_MS);
const f = (n: number) => n.toFixed(1);

interface Point {
  t: number;
  v: number;
}

const valueAt = (s: ChartSeries, t: number) => estimateFor(s.body, s.drinks.filter((d) => d.createdAt < t), t).permilles;

const sample = (s: ChartSeries, from: number, to: number, now: number): Point[] => chartTimes({ from, to, now }).map((t) => ({ t, v: valueAt(s, t) }));

const rounded = (v: number) => Math.round(v * 1000) / 1000;

/** Someone's curve at a chart's quarter hours, as ChartLine has it: everything on their line but "now". */
interface Curve {
  points: readonly [number, number][];
  /** The highest of them, not rounded. */
  peak: number;
}

function curveOf(s: ChartSeries, from: number, to: number): Curve {
  const sampled = sample(s, from, to, from);
  return { points: sampled.map((p): [number, number] => [p.t, rounded(p.v)]), peak: Math.max(...sampled.map((p) => p.v)) };
}

/**
 * People's curves at the chart's quarter hours, kept between charts: a watched group's is drawn again
 * and again, and until someone drinks only "now" has moved. Known by all that a curve is worked out
 * from (the body with its model, the drinks, the window), so a kept one is never out of date. The
 * charts share its points, so nobody may change them.
 */
export class Curves {
  private fresh = new Map<string, Curve>();
  private old = new Map<string, Curve>();

  /** Keeps at least the `keep` used last, and at most twice as many. */
  constructor(private readonly keep = 3000) {}

  of(s: ChartSeries, from: number, to: number): Curve {
    const key = `${from} ${to} ${JSON.stringify(s.body)} ${s.drinks.map((d) => `${d.alcoholMg}@${d.createdAt}`).join()}`;
    let curve = this.fresh.get(key);
    if (curve) return curve;
    curve = this.old.get(key) ?? curveOf(s, from, to);
    if (this.fresh.size >= this.keep) {
      this.old = this.fresh;
      this.fresh = new Map();
    }
    this.fresh.set(key, curve);
    return curve;
  }
}

/**
 * Drops the flat zero runs before the first and after the last non-zero value (keeping one
 * zero point at each end so the line starts/ends on the baseline), so lines don't pile up
 * along the axis.
 */
function trimZeroEnds(points: Point[]): Point[] {
  const first = points.findIndex((p) => p.v > EPS);
  if (first === -1) return [];
  let last = points.length - 1;
  while (points[last]!.v <= EPS) last -= 1;
  return points.slice(Math.max(0, first - 1), Math.min(points.length, last + 2));
}

/** The number a key's preferred colour comes from; kept, as a watched group's chart is made again and again. */
const colorHashes = new Map<string, number>();
function colorHash(key: string): number {
  let hash = colorHashes.get(key);
  if (hash === undefined) {
    hash = Number.parseInt(sha256Hex(key).slice(0, 8), 16);
    if (colorHashes.size >= 10_000) colorHashes.clear();
    colorHashes.set(key, hash);
  }
  return hash;
}

/**
 * Colour slots (see shared/colors.ts) for the people on one chart, never two the same. Colour
 * follows the person, not their rank: each key has a preferred slot derived from a hash of it,
 * so someone keeps their colour from one chart to the next. Up to FIXED_COLORS people share the
 * validated palette; a bigger chart uses as many slots as it has people (generated colours past
 * the palette). Collisions take the next free slot, resolved in key order so the result is
 * deterministic.
 */
export function assignColors(keys: readonly string[]): Map<string, number> {
  const size = Math.max(FIXED_COLORS, keys.length);
  const taken = new Set<number>();
  const out = new Map<string, number>();
  for (const key of [...new Set(keys)].sort()) {
    let slot = colorHash(key) % size;
    while (taken.has(slot)) slot = (slot + 1) % size;
    taken.add(slot);
    out.set(key, slot);
  }
  return out;
}

/**
 * The same numbers buildPermilleChart draws (same window, step and colours), as JSON. Used by
 * the website so its chart and the bot's picture agree. `curves`: for a chart built often.
 */
export function buildChartData(series: readonly ChartSeries[], now: number, history?: { from: number; to: number }, curves?: Curves): ChartData {
  const from = history ? floorHour(history.from) : floorHour(now - PAST_MS);
  const to = history ? ceilHour(history.to) : ceilHour(now + FORECAST_MS);
  if (history) now = to;
  const drawn = series
    .map((s) => {
      const curve = curves?.of(s, from, to) ?? curveOf(s, from, to);
      const current = valueAt(s, now);
      const points = [...curve.points];
      const place = (now - from) / STEP_MS;
      if (!Number.isInteger(place)) points.splice(Math.ceil(place), 0, [now, rounded(current)]);
      return { key: s.colorKey ?? s.id, id: s.id, name: s.name, current, peak: Math.max(curve.peak, current), points };
    })
    .filter((l) => l.peak > EPS)
    .sort((a, b) => b.peak - a.peak);
  // Colours go to the drawn lines only (as on the bot's chart): a big group's members who drank
  // nothing would otherwise push it onto the overview palette, whose extra colours the website
  // has no class for, so they all came out as the first series colour.
  const slots = assignColors(drawn.map((l) => l.key));
  const lines = drawn.map(({ key, id, name, ...rest }): ChartLine => ({ id, name, slot: slots.get(key)!, ...rest }));
  return history ? { now, from, to, lines, history: true } : { now, from, to, lines };
}

/** The highest point of the curve buildChartData draws for one person over `history` (‰; 0 when it draws none). */
export function historyPeak(body: PersonBody, drinks: readonly DrinkSample[], history: { from: number; to: number }): number {
  const to = ceilHour(history.to);
  const peak = Math.max(...sample({ id: "", name: "", body, drinks }, floorHour(history.from), to, to).map((p) => p.v));
  return peak > EPS ? peak : 0;
}

/** The line under the title: when the chart was drawn, or which night it shows. */
function subtitle(input: ChartInput, end: number): string {
  const l = input.labels ?? FINNISH_LABELS;
  if (!input.range) return l.subtitle(longDate(end), hhmm(end));
  const { from } = input.range;
  return l.subtitleRange(l.at(shortDate(from), hhmm(from)), l.at(shortDate(end), hhmm(end)));
}

function niceStep(max: number): number {
  for (const step of [0.1, 0.2, 0.25, 0.5, 1, 2]) if (max / step <= 6) return step;
  return 5;
}

export function buildPermilleChart(input: ChartInput): ChartResult | null {
  const { range } = input;
  // With a range, "now" is where drawing ends.
  const now = range ? Math.min(range.to, input.now) : input.now;
  const from = range ? floorHour(range.from) : floorHour(now - PAST_MS);
  const to = range ? now : ceilHour(now + FORECAST_MS);

  const sampled = input.series
    .map((s) => {
      const points = sample(s, from, to, now);
      return {
        s,
        points,
        peak: Math.max(...points.map((p) => p.v)),
        current: points.find((p) => p.t === now)!.v,
      };
    })
    .filter((x) => x.peak > EPS)
    .sort((a, b) => b.peak - a.peak);
  if (sampled.length === 0) return null;

  // Page 0 is an overview of everyone (when there are several groups); then groups of
  // CHART_PAGE_SIZE ranked by peak. The time range is shared; the ‰ axis fits each page, so a
  // runaway leader does not flatten the other pages.
  const groups = Math.ceil(sampled.length / CHART_PAGE_SIZE);
  const hasOverview = groups > 1;
  const pages = groups + (hasOverview ? 1 : 0);
  const page = Math.min(Math.max(Math.trunc(input.page ?? 0), 0), pages - 1);
  const overview = hasOverview && page === 0;
  const group = page - (hasOverview ? 1 : 0);
  const shown = overview ? sampled : sampled.slice(group * CHART_PAGE_SIZE, (group + 1) * CHART_PAGE_SIZE);
  const words = input.labels ?? FINNISH_LABELS;
  const label = !hasOverview ? "" : overview ? words.all : `${group + 1}/${groups}`;
  const title = !hasOverview || overview ? truncate(input.title, 60) : `${truncate(input.title, 52)} (${label})`;
  // Slots are assigned over everyone drawn, not per page, so the overview, the pages and the
  // website's chart all give a person the same colour.
  const slots = assignColors(sampled.map((x) => x.s.colorKey ?? x.s.id));
  const color = new Map(sampled.map((x) => [x.s.id, seriesColor(slots.get(x.s.colorKey ?? x.s.id)!, "light")]));

  // Visible time range: trim empty hours at both ends, keep at least 6 h and 2 h of forecast.
  const nonZero = sampled.flatMap((x) => x.points.filter((p) => p.v > EPS).map((p) => p.t));
  let viewStart = Math.max(from, floorHour(Math.min(...nonZero) - HOUR_MS));
  let viewEnd = Math.min(to, ceilHour(Math.max(Math.max(...nonZero) + 30 * 60_000, range ? 0 : now + 2 * HOUR_MS)));
  if (viewEnd - viewStart < MIN_SPAN_MS) viewStart = Math.max(from, viewEnd - MIN_SPAN_MS);
  if (viewEnd - viewStart < MIN_SPAN_MS) viewEnd = Math.min(to, viewStart + MIN_SPAN_MS);

  // Layout
  const single = !range && shown.length === 1 && pages === 1 && !input.named;
  // Direct labels for up to four people still above zero: someone back at zero keeps their line,
  // dot and legend entry, but their name doesn't crowd the axis. A single person's chart has no
  // legend, so their label stays.
  const labelled = single ? shown : shown.filter((x) => x.current > EPS);
  const direct = !range && labelled.length > 0 && labelled.length <= DIRECT_LABEL_MAX;
  // The legend's number: the current value, or over a past night the peak.
  const value = (x: (typeof shown)[number]) => (range ? x.peak : x.current);
  // Legend: as many equal-width columns as the longest entry allows (at most 5), rows centred.
  const legendFont = overview ? 12 : 14;
  const legendName = overview ? 14 : 22;
  const legendText = (x: (typeof shown)[number]) => `${truncate(x.s.name, legendName)} ${pm(value(x))}`;
  const LEGEND_GAP = 24;
  const legendColW = Math.max(...shown.map((x) => 28 + [...legendText(x)].length * legendFont * 0.58)) + LEGEND_GAP;
  const legendCols = Math.max(1, Math.min(5, Math.floor((W - 2 * PAD + LEGEND_GAP) / legendColW), shown.length));
  const rowH = overview ? 22 : 26;
  const legendRows = single ? 0 : Math.ceil(shown.length / legendCols);
  const plotLeft = PAD + 48;
  const plotRight = W - PAD;
  const legendTop = 96; // legend sits under the title, like the old bot's charts
  const plotTop = single ? 112 : legendTop + (legendRows - 1) * rowH + 36;
  const plotBottom = plotTop + 320;
  const H = plotBottom + 64;

  const yMaxRaw = Math.max(0.5, ...shown.map((x) => x.peak)) * 1.08;
  const yStep = niceStep(yMaxRaw);
  const yMax = Math.ceil(yMaxRaw / yStep) * yStep;
  const x = (t: number) => plotLeft + ((t - viewStart) / (viewEnd - viewStart)) * (plotRight - plotLeft);
  const y = (v: number) => plotBottom - (v / yMax) * (plotBottom - plotTop);
  const nowX = x(now);

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`,
    `<rect width="${W}" height="${H}" fill="${SURFACE}"/>`,
    `<text x="${W / 2}" y="40" font-size="22" font-weight="bold" fill="${INK.primary}" text-anchor="middle">${esc(title)}</text>`,
    `<text x="${W / 2}" y="66" font-size="14" fill="${INK.secondary}" text-anchor="middle">${esc(subtitle(input, now))}</text>`,
  );

  // Forecast wash + "nyt" marker
  if (!range) {
    out.push(
      `<rect x="${f(nowX)}" y="${plotTop}" width="${f(plotRight - nowX)}" height="${plotBottom - plotTop}" fill="${WASH}" opacity="0.7"/>`,
      `<text x="${f(plotRight - 6)}" y="${plotTop + 16}" font-size="12" fill="${INK.muted}" text-anchor="end">${esc(words.forecast)}</text>`,
    );
  }

  // Y grid + labels
  for (let v = 0; v <= yMax + 1e-9; v += yStep) {
    const yy = f(y(v));
    out.push(
      `<line x1="${plotLeft}" x2="${plotRight}" y1="${yy}" y2="${yy}" stroke="${v === 0 ? AXIS : GRID}" stroke-width="1"/>`,
      `<text x="${plotLeft - 8}" y="${f(y(v) + 4)}" font-size="13" fill="${INK.muted}" text-anchor="end">${num(v)}</text>`,
    );
  }
  const midY = (plotTop + plotBottom) / 2;
  out.push(
    `<text x="${PAD - 6}" y="${f(midY)}" font-size="13" fill="${INK.muted}" text-anchor="middle" transform="rotate(-90 ${PAD - 6} ${f(midY)})">${esc(words.axisPermilles)}</text>`,
    `<text x="${f((plotLeft + plotRight) / 2)}" y="${plotBottom + 50}" font-size="13" fill="${INK.muted}" text-anchor="middle">${esc(words.axisTime)}</text>`,
  );

  // X labels (Helsinki hours)
  const spanH = (viewEnd - viewStart) / HOUR_MS;
  const xStepH = [1, 2, 3].find((s) => spanH / s <= 40) ?? 4;
  for (let t = ceilHour(viewStart); t <= viewEnd; t += HOUR_MS) {
    const hour = Number(hhmm(t).slice(0, 2));
    if (hour % xStepH !== 0) continue;
    out.push(`<line x1="${f(x(t))}" x2="${f(x(t))}" y1="${plotTop}" y2="${plotBottom}" stroke="${GRID}" stroke-width="1"/>`);
    out.push(`<text x="${f(x(t))}" y="${plotBottom + 22}" font-size="13" fill="${INK.muted}" text-anchor="middle">${hour}</text>`);
  }

  if (!range) {
    out.push(
      `<line x1="${f(nowX)}" x2="${f(nowX)}" y1="${plotTop}" y2="${plotBottom}" stroke="${INK.muted}" stroke-width="1"/>`,
      `<text x="${f(nowX)}" y="${plotTop - 8}" font-size="12" fill="${INK.secondary}" text-anchor="middle">${esc(words.now)}</text>`,
    );
  }

  // Lines: past solid, forecast dashed (same colour)
  const pathOf = (pts: Point[]) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"}${f(x(p.t))},${f(y(p.v))}`).join(" ");
  for (const s of shown) {
    const visible = trimZeroEnds(s.points.filter((p) => p.t >= viewStart && p.t <= viewEnd));
    const past = visible.filter((p) => p.t <= now);
    const future = visible.filter((p) => p.t >= now);
    const c = color.get(s.s.id)!;
    const common = `fill="none" stroke="${c}" stroke-width="${overview ? 1.8 : 2.5}" stroke-linejoin="round" stroke-linecap="round"`;
    if (past.length > 1) out.push(`<path d="${pathOf(past)}" ${common}/>`);
    if (future.length > 1) out.push(`<path d="${pathOf(future)}" ${common} stroke-dasharray="2 6"/>`);
    // an hourly dot on each line, as in the old charts
    for (const p of visible) {
      if (p.t % HOUR_MS !== 0 || p.t === now) continue;
      out.push(`<circle cx="${f(x(p.t))}" cy="${f(y(p.v))}" r="${overview ? 2 : 3}" fill="${c}"/>`);
    }
  }
  // "now" dots with a surface ring, drawn above all lines
  for (const s of range ? [] : shown) {
    out.push(`<circle cx="${f(nowX)}" cy="${f(y(s.current))}" r="4.5" fill="${color.get(s.s.id)}" stroke="${SURFACE}" stroke-width="2"/>`);
  }

  // Direct labels at the "now" dot, pushed apart vertically with leader lines when needed
  if (direct) {
    const labels = labelled
      .map((s) => ({
        dotY: y(s.current),
        y: y(s.current) - 10,
        text: single ? pm(s.current) : `${truncate(s.s.name, 16)} ${pm(s.current)}`,
      }))
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) labels[i]!.y = Math.max(labels[i]!.y, labels[i - 1]!.y + 17);
    for (const l of labels) l.y = Math.min(Math.max(l.y, plotTop + 14), plotBottom - 4);
    for (let i = labels.length - 2; i >= 0; i--) labels[i]!.y = Math.min(labels[i]!.y, labels[i + 1]!.y - 17); // keep apart at the bottom edge
    const maxChars = Math.max(...labels.map((l) => [...l.text].length));
    const toRight = nowX + 10 + maxChars * 7.6 <= plotRight;
    const lx = toRight ? nowX + 10 : nowX - 10;
    for (const l of labels) {
      if (Math.abs(l.y - 4 - l.dotY) > 12) {
        out.push(`<line x1="${f(nowX)}" y1="${f(l.dotY)}" x2="${f(lx + (toRight ? -2 : 2))}" y2="${f(l.y - 4)}" stroke="${INK.muted}" stroke-width="1"/>`);
      }
      out.push(
        `<text x="${f(lx)}" y="${f(l.y)}" font-size="13" fill="${INK.primary}" text-anchor="${toRight ? "start" : "end"}" stroke="${SURFACE}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(l.text)}</text>`,
      );
    }
  }

  // Legend (two or more series): line key + name + current value (a night's: peak), ordered by it
  if (!single) {
    const entries = [...shown].sort((a, b) => value(b) - value(a) || b.peak - a.peak);
    entries.forEach((s, i) => {
      const row = Math.floor(i / legendCols);
      const inRow = Math.min(legendCols, entries.length - row * legendCols);
      const lx = (W - (inRow * legendColW - LEGEND_GAP)) / 2 + (i % legendCols) * legendColW;
      const ly = legendTop + row * rowH;
      out.push(
        `<line x1="${f(lx)}" x2="${f(lx + 20)}" y1="${ly - 5}" y2="${ly - 5}" stroke="${color.get(s.s.id)}" stroke-width="2" stroke-linecap="round"/>`,
        `<circle cx="${f(lx + 10)}" cy="${ly - 5}" r="4" fill="${color.get(s.s.id)}"/>`,
        `<text x="${f(lx + 28)}" y="${ly}" font-size="${legendFont}" fill="${INK.primary}">${esc(truncate(s.s.name, legendName))} <tspan fill="${INK.secondary}">${pm(value(s))}</tspan></text>`,
      );
    });
  }

  out.push("</svg>");
  return { svg: out.join("\n"), width: W, height: H, shown: shown.length, page, pages, label };
}
