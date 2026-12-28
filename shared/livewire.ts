// A group's live stream as only what changed since the last message (?chart=moves): the page of a big
// group is hundreds of kilobytes, but when someone logs a drink one line changes, and with the clock
// only everyone's number now. The first message of every connection is whole. src/server/livewire.ts
// writes these; LiveReader puts them back together into exactly the view the JSON route gives
// (test/livewire.test.ts), so a page neither knows nor shows the difference.
//
// Numbers now (‰) go out again and again, so they are whole hundred-thousandths, except one that would
// then show other digits than elsewhere (wireUnits). Everything else is exact.

import type { BoardRow, ChartData } from "./api.ts";
import { chartTimes, readView, STEP_MS } from "./chartwire.ts";

const PERMILLE_UNITS = 100_000;

/** A ‰ as sent: short, but never so that its two decimals, or its point on the chart, would come out different. */
export function wireUnits(permille: number): number {
  const units = Math.round(permille * PERMILLE_UNITS);
  const back = units / PERMILLE_UNITS;
  return back.toFixed(2) === permille.toFixed(2) && nowPoint(back) === nowPoint(permille) ? units : permille * PERMILLE_UNITS;
}

/** What stays of a line while its person drinks nothing: all but where it is now, and its colour. */
export interface WireLine {
  id: string;
  name: string;
  /** Left out when its highest point is right now: that changes all the time. */
  peak?: number;
  /** As PackedLine, but without the point at "now" when that falls between two others. */
  at: number;
  v: number[];
}

/** What stays of a member's row: all but the ‰. A screen's rows have no ref or role. */
export type WireRow = Pick<BoardRow, "name" | "standardDrinks12h"> & Partial<Pick<BoardRow, "ref" | "role">>;

/** From one list to the next: first the old places that go, then what comes, each at its new place (ascending). */
export interface WirePatch<T> {
  gone?: number[];
  put?: [place: number, item: T][];
}

interface WireNumbers {
  /** The rows' ‰, in the rows' order. */
  p?: number[];
  /** The lines' ‰ now, in the lines' order; left out when each is that of the row with its id. */
  c?: number[];
  /** The lines' colour slots, in their order: apart from the lines, as one more person drinking can change everyone's (assignColors). */
  s?: number[];
}

export interface WireWhole extends WireNumbers {
  live: "whole";
  now: number;
  /** The view's other fields; `me`: the viewer's own row, on a group's page. */
  rest: { me?: string } & Record<string, unknown>;
  chart: Pick<ChartData, "now" | "from" | "to">;
  /** By id. The page has them by their peaks, and those with the same in this order. */
  lines: WireLine[];
  /** By name. The page has them by ‰, and those with the same in this order. */
  rows: WireRow[];
  p: number[];
  s: number[];
}

/**
 * The chart's window went on with the clock (every full hour). The lines stay as they are where the old
 * and the new window overlap, so only what comes at their ends is sent. For `?chart=moves` only: a page
 * from before this gets a whole message.
 */
export interface WireWindow {
  from: number;
  to: number;
  /** The lines that aren't at zero after the old window's end: the line's place, then its values from there on. */
  ends: number[][];
}

/** What isn't there is as before. */
export interface WireChanges extends WireNumbers {
  live: "changes";
  now: number;
  /** The chart's own `now`. */
  t: number;
  /** Comes before `lines`, whose places are among the lines already moved. */
  window?: WireWindow;
  rest?: WireWhole["rest"];
  lines?: WirePatch<WireLine>;
  rows?: WirePatch<WireRow>;
}

/**
 * The lines in the next window, each as the server writes it there unless something else in it changed
 * too: the server works out the same ones and sends the rest as a patch (src/server/livewire.ts).
 */
export function moveLines(lines: readonly WireLine[], was: Pick<ChartData, "from" | "to">, { from, ends }: WireWindow): WireLine[] {
  const skip = (from - was.from) / STEP_MS;
  const endAt = (was.to - from) / STEP_MS + 1;
  const endOf = new Map(ends.map(([place, ...values]) => [place!, values]));
  return lines.map((line, place) => {
    const v = line.v.slice(Math.max(0, skip - line.at));
    let at = Math.max(0, line.at - skip);
    const end = endOf.get(place);
    if (end) {
      if (!v.length) at = endAt;
      while (at + v.length < endAt) v.push(0);
      v.push(...end);
    }
    let first = 0;
    let last = v.length;
    while (first < last && v[first] === 0) first += 1;
    while (last > first && v[last - 1] === 0) last -= 1;
    return { ...line, at: at + first, v: v.slice(first, last) };
  });
}

export function applyPatch<T>(list: readonly T[], { gone = [], put = [] }: WirePatch<T>): T[] {
  const without = new Set(gone);
  const kept = list.filter((_, i) => !without.has(i));
  const out: T[] = [];
  let k = 0;
  for (const [place, item] of put) {
    while (out.length < place && k < kept.length) out.push(kept[k++]!);
    out.push(item);
  }
  while (k < kept.length) out.push(kept[k++]!);
  return out;
}

/** Reads one connection's messages, in order. A new connection needs a new reader, or begins with a whole message. */
export class LiveReader<T extends { chart: ChartData }> {
  private last: (Omit<WireWhole, "live" | "now" | "c"> & { c: number[] | null }) | null = null;

  /** The view after this message; null when it can't follow from the last one: connect again. */
  read(json: string): T | null {
    const m = JSON.parse(json) as WireWhole | WireChanges | { live?: undefined };
    // A person's own screen, or a server from before this: the whole view in one of the older forms.
    if (m.live === undefined) return readView<T>(json);
    if (m.live === "whole") {
      this.last = { rest: m.rest, chart: m.chart, lines: m.lines, rows: m.rows, p: m.p, c: m.c ?? null, s: m.s };
    } else {
      const was = this.last;
      if (!was) return null;
      const lines = m.window ? moveLines(was.lines, was.chart, m.window) : was.lines;
      const { from, to } = m.window ?? was.chart;
      this.last = {
        rest: m.rest ?? was.rest,
        chart: { now: m.t, from, to },
        lines: m.lines ? applyPatch(lines, m.lines) : lines,
        rows: m.rows ? applyPatch(was.rows, m.rows) : was.rows,
        ...(m.p ? { p: m.p, c: m.c ?? null } : { p: was.p, c: was.c }),
        s: m.s ?? was.s,
      };
    }
    const view = this.view(m.now);
    if (!view) this.last = null;
    return view;
  }

  private view(now: number): T | null {
    const { rest, chart, lines, rows, p, c, s } = this.last!;
    if (p.length !== rows.length || s.length !== lines.length || (c && c.length !== lines.length)) return null;
    const { me, ...fields } = rest;
    const members = rows
      .map((row, i) => ({ ...row, permille: p[i]! / PERMILLE_UNITS, ...(row.ref !== undefined && { isMe: row.ref === me }) }))
      .sort((a, b) => b.permille - a.permille);

    const byRef = c ? null : new Map(rows.map((row, i) => [row.ref, p[i]!]));
    const times = chartTimes(chart);
    const apart = nowApart(chart);
    const drawn: ChartData["lines"] = [];
    for (const [i, { at, v, peak, ...line }] of lines.entries()) {
      const units = c ? c[i] : byRef!.get(line.id);
      if (units === undefined) return null;
      const current = units / PERMILLE_UNITS;
      let k = -at;
      const points = times.map((t): [number, number] => [t, apart && t === chart.now ? nowPoint(current) : (v[k++] ?? 0) / 1000]);
      drawn.push({ ...line, slot: s[i]!, current, peak: peak ?? current, points });
    }
    drawn.sort((a, b) => b.peak - a.peak);
    return { ...fields, now, chart: { ...chart, lines: drawn }, members } as unknown as T;
  }
}

/** Whether "now" is a point of its own, between two of the chart's quarter hours. */
export const nowApart = ({ now, from }: Pick<ChartData, "now" | "from">) => (now - from) % STEP_MS !== 0;

/** A line's point at "now": thousandths, as all its points. */
export const nowPoint = (current: number) => Math.round(current * 1000) / 1000;
