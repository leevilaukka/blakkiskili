// The personal model's history (table bac_model_history): which parameters an account's estimates
// use from when. Read with every profile and group member, so that estimateFor (src/lib/bac.ts)
// uses, for each moment, the parameters in force then. Written only by services/calibration.ts.

import type { Database } from "bun:sqlite";
import type { ModelSegment, PersonalParams } from "../lib/bac.ts";

interface Row {
  user_id: string;
  from_at: number;
  dose_factor: number | null;
  elimination_rate: number | null;
  model_version: string | null;
}

export interface StoredSegment extends ModelSegment {
  /** The fitting method of `params` (PERSONAL_MODEL.version); null with the default model. */
  version: string | null;
}

const toSegment = (r: Row): StoredSegment => ({
  from: r.from_at,
  params: r.dose_factor === null || r.elimination_rate === null ? null : { doseFactor: r.dose_factor, eliminationRate: r.elimination_rate },
  version: r.model_version,
});

/** One account's history, oldest first. */
export function modelHistory(db: Database, userId: string): StoredSegment[] {
  return (db.query("SELECT * FROM bac_model_history WHERE user_id = ? ORDER BY from_at").all(userId) as Row[]).map(toSegment);
}

/** The histories of many accounts (group members), oldest first; accounts without one are missing. */
export function modelHistories(db: Database, userIds: readonly string[]): Map<string, StoredSegment[]> {
  const out = new Map<string, StoredSegment[]>();
  if (userIds.length === 0) return out;
  const rows = db
    .query(`SELECT * FROM bac_model_history WHERE user_id IN (SELECT value FROM json_each(?)) ORDER BY user_id, from_at`)
    .all(JSON.stringify(userIds)) as Row[];
  for (const r of rows) {
    const list = out.get(r.user_id) ?? [];
    list.push(toSegment(r));
    out.set(r.user_id, list);
  }
  return out;
}

/** Starts a segment at `from` (replacing one that starts at the same moment). */
export function startSegment(db: Database, userId: string, from: number, params: PersonalParams | null, version: string) {
  db.query(
    "INSERT OR REPLACE INTO bac_model_history (user_id, from_at, dose_factor, elimination_rate, model_version) VALUES (?, ?, ?, ?, ?)",
  ).run(userId, from, params?.doseFactor ?? null, params?.eliminationRate ?? null, params ? version : null);
}
