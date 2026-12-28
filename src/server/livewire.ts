// Writes a group's live stream as what changed since the viewer's last message (the forms and the
// reader are in shared/livewire.ts).
//
// Nearly everything is the same for everyone watching a group, so it is written once per board and
// shared: a Snapshot is a board as text, line by line and row by row, and the step from one snapshot
// to the next is worked out once however many viewers take it. A viewer's own part (`rest`) is small.
// What a viewer was last sent is kept as its Sent, so nothing here may hold on to a Board: its
// charts' points are many times bigger.

import { STEP_MS } from "../../shared/chartwire.ts";
import { moveLines, nowApart, wireUnits, type WireLine, type WireRow, type WireWindow } from "../../shared/livewire.ts";
import type { Board } from "./boards.ts";

/** A view of a group: the board it shares with everyone else's, and its own fields. */
export interface BoardView {
  now: number;
  board: Board;
  /** The viewer's own row (its ref); left out on a screen. */
  me?: string;
  rest: object;
}

interface Item {
  key: string;
  json: string;
}

interface Snapshot {
  now: number;
  from: number;
  to: number;
  lines: Item[];
  rows: Item[];
  /** `"p":[…]`, and `,"c":[…]` when the lines' numbers can't be had from the rows. */
  numbers: string;
  /** `"s":[…]`. */
  slots: string;
  /** About how long all of it is, in characters. */
  size: number;
  whole?: string;
  steps: WeakMap<Snapshot, string>;
}

/** What a viewer has: compared with, never sent. */
export interface Sent {
  snapshot: Snapshot;
  rest: string;
}

const snapshots = new WeakMap<Board, Snapshot>();
function snapshotOf(board: Board): Snapshot {
  const made = snapshots.get(board);
  if (made) return made;
  const { chart, byName, roles, screen } = board;
  const apart = nowApart(chart);
  const byId = chart.lines.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  const lines = byId.map(({ id, name, peak, current, points }): Item => {
    const v = points.filter(([t]) => !apart || t !== chart.now).map((p) => Math.round(p[1] * 1000));
    let at = 0;
    let end = v.length;
    while (at < end && v[at] === 0) at += 1;
    while (end > at && v[end - 1] === 0) end -= 1;
    return { key: id, json: JSON.stringify({ id, name, ...(peak !== current && { peak }), at, v: v.slice(at, end) } satisfies WireLine) };
  });
  const rows = byName.map(({ ref, name, standardDrinks12h }): Item => {
    // A screen's rows say nothing that would tie them to the group page's (see screenRef in boards.ts).
    const row: WireRow = screen ? { name, standardDrinks12h } : { ref, name, standardDrinks12h, role: roles.get(ref) ?? "member" };
    return { key: ref, json: JSON.stringify(row) };
  });
  const byRef = new Map(byName.map((r) => [r.ref, r.permille]));
  const known = !screen && byId.every((l) => byRef.get(l.id) === l.current);
  const p = `"p":[${byName.map((r) => wireUnits(r.permille)).join()}]`;
  const numbers = known ? p : `${p},"c":[${byId.map((l) => wireUnits(l.current)).join()}]`;
  const slots = `"s":[${byId.map((l) => l.slot).join()}]`;
  const size = [...lines, ...rows].reduce((sum, item) => sum + item.json.length + 1, numbers.length + slots.length);
  const snapshot: Snapshot = { now: chart.now, from: chart.from, to: chart.to, lines, rows, numbers, slots, size, steps: new WeakMap() };
  snapshots.set(board, snapshot);
  return snapshot;
}

const list = (items: readonly Item[]) => `[${items.map((i) => i.json).join()}]`;

/** `,"<name>":<WirePatch>`, or nothing when the lists are the same. */
function patch(name: string, was: readonly Item[], is: readonly Item[]): string {
  const places = new Map(was.map((item, i) => [item.key, i]));
  const kept = new Set<number>();
  const put: string[] = [];
  let last = -1;
  is.forEach((item, i) => {
    const place = places.get(item.key);
    // Stays when it is the same and still after the last one that stayed.
    if (place !== undefined && place > last && was[place]!.json === item.json) {
      kept.add(place);
      last = place;
    } else put.push(`[${i},${item.json}]`);
  });
  const gone = was.flatMap((_, i) => (kept.has(i) ? [] : i));
  if (!gone.length && !put.length) return "";
  return `,"${name}":{"gone":[${gone.join()}],"put":[${put.join()}]}`;
}

const whole = (s: Snapshot) =>
  (s.whole ??= `"live":"whole","chart":${JSON.stringify({ now: s.now, from: s.from, to: s.to })},"lines":${list(s.lines)},"rows":${list(s.rows)},${s.numbers},${s.slots}`);

/** The chart's window going on from one snapshot to the next, and the lines as the page then has them; null when the two don't overlap or it went back. */
function move(was: Snapshot, is: Snapshot): { window: WireWindow; lines: Item[] } | null {
  if (is.from < was.from || is.to < was.to || is.from > was.to) return null;
  const endAt = (was.to - is.from) / STEP_MS + 1;
  const next = new Map(is.lines.map((item) => [item.key, item.json]));
  const window: WireWindow = { from: is.from, to: is.to, ends: [] };
  for (const [place, { key }] of was.lines.entries()) {
    const json = next.get(key);
    if (json === undefined) continue; // the patch takes it out
    const { at, v } = JSON.parse(json) as WireLine;
    // v ends in something other than zero, so a line that is back at zero by then has nothing here.
    const end = Array.from({ length: Math.max(0, at + v.length - endAt) }, (_, i) => v[endAt + i - at] ?? 0);
    if (end.length) window.ends.push([place, ...end]);
  }
  const moved = moveLines(was.lines.map((item) => JSON.parse(item.json) as WireLine), was, window);
  return { window, lines: moved.map((line) => ({ key: line.id, json: JSON.stringify(line) })) };
}

/** The step between two snapshots, or "" when the whole is as good: nearly everything changed, or the hour did and the page can't move its chart (`moves`). */
function step(was: Snapshot, is: Snapshot, moves: boolean): string {
  const same = was.from === is.from && was.to === is.to;
  if (!same && !moves) return "";
  let text = is.steps.get(was);
  if (text === undefined) {
    text = "";
    const moved = same ? null : move(was, is);
    if (same || moved) {
      text = `"live":"changes","t":${is.now}`;
      if (moved) text += `,"window":${JSON.stringify(moved.window)}`;
      text += `${patch("lines", moved?.lines ?? was.lines, is.lines)}${patch("rows", was.rows, is.rows)}`;
      if (was.numbers !== is.numbers) text += `,${is.numbers}`;
      if (was.slots !== is.slots) text += `,${is.slots}`;
      if (text.length > is.size / 2) text = "";
    }
    is.steps.set(was, text);
  }
  return text;
}

/**
 * How long the hub waits after a push of changes, as if this share of the whole had been sent: working a
 * big group out takes the server's one CPU as much as sending it did. 1,000 members then get theirs
 * every 2 s or so, 300 and fewer every second.
 */
const WORK = 0.6;

/**
 * The message that takes a viewer from what it was `sent` (nothing yet: undefined) to the view, and what
 * it then has. `moves`: its page can move the chart's window (WireWindow).
 */
export function changesJson({ now, board, me, rest }: BoardView, sent?: Sent, moves = false): { text: string; sent: Sent; weight: number } {
  const snapshot = snapshotOf(board);
  const own = JSON.stringify({ ...rest, me });
  const changes = sent ? step(sent.snapshot, snapshot, moves) : "";
  const text = changes ? `{${changes},"now":${now}${sent!.rest === own ? "" : `,"rest":${own}`}}` : `{${whole(snapshot)},"now":${now},"rest":${own}}`;
  return { text, sent: { snapshot, rest: own }, weight: snapshot.size * WORK };
}
