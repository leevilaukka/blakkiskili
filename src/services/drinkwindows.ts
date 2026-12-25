// Many stretches of one account's drinks, read with one query: Calibrate looks at the days before
// each of up to 1,000 readings, and the mornings (services/hangovers.ts) at every rated night.

import type { Database } from "bun:sqlite";
import type { DrinkSample } from "../lib/alcomath.ts";

/** Epoch ms, `from` inclusive, `to` exclusive. */
export interface DrinkWindow {
  from: number;
  to: number;
}

/** `windows` in order, overlapping and touching ones joined, so no drink is read twice. */
export function joinWindows(windows: readonly DrinkWindow[]): DrinkWindow[] {
  const joined: DrinkWindow[] = [];
  for (const w of [...windows].sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
    else joined.push({ from: w.from, to: w.to });
  }
  return joined;
}

/**
 * Reads the account's drinks within `windows` and returns what gives one window's drinks,
 * ascending: the same rows in the same order as a query for that window alone. Only the windows
 * are read, however far apart they are, not the years between them. A window that wasn't among
 * `windows` would come back incomplete.
 */
export function readWindows(db: Database, userId: string, windows: readonly DrinkWindow[]): (w: DrinkWindow) => DrinkSample[] {
  if (windows.length === 0) return () => [];
  // CROSS JOIN: SQLite then takes the windows first and seeks each in the index (user_id, created_at).
  const drinks = (
    db
      .query(
        `SELECT d.alcohol_mg, d.created_at
         FROM json_each(?) w CROSS JOIN drinks d
         WHERE d.user_id = ? AND d.created_at >= json_extract(w.value, '$[0]') AND d.created_at < json_extract(w.value, '$[1]')
         ORDER BY d.created_at, d.id`,
      )
      .all(JSON.stringify(joinWindows(windows).map((w) => [w.from, w.to])), userId) as { alcohol_mg: number; created_at: number }[]
  ).map((d): DrinkSample => ({ alcoholMg: d.alcohol_mg, createdAt: d.created_at }));

  /** The first drink at or after `t`. */
  const firstFrom = (t: number) => {
    let low = 0;
    let high = drinks.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (drinks[mid]!.createdAt < t) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return (w) => drinks.slice(firstFrom(w.from), firstFrom(w.to));
}
