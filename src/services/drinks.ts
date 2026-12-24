import { calculateEbac, type Ebac } from "../lib/alcomath.ts";
import { estimateFor } from "../lib/bac.ts";
import { EBAC_WINDOW_MS, nightsOf, SESSION_GAP_MS } from "../lib/nights.ts";
import { DAY_MS, HOUR_MS } from "../lib/units.ts";
import type { DrinkNight } from "../../shared/api.ts";
import type { Accounts, Profile } from "./accounts.ts";
import { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";

export interface Drink {
  id: number;
  alcoholMg: number;
  description: string;
  createdAt: number;
  productId: string | null;
  kcal: number | null;
}

interface DrinkRow {
  id: number;
  alcohol_mg: number;
  description: string;
  created_at: number;
  product_id: string | null;
  kcal: number | null;
}

const toDrink = (r: DrinkRow): Drink => ({
  id: r.id,
  alcoholMg: r.alcohol_mg,
  description: r.description,
  createdAt: r.created_at,
  productId: r.product_id,
  kcal: r.kcal,
});

/** Energy of a set of drinks: the known total, and how many drinks had no energy data. */
export interface Energy {
  kcal: number;
  unknown: number;
}

export { EBAC_WINDOW_MS, SESSION_GAP_MS };

export interface LateDrink {
  description: string;
  mg: number;
}

/** Which drinks the logbook shows: `from` inclusive, `to` exclusive, `q` a substring of the description. */
export interface DrinkFilter {
  from?: number;
  to?: number;
  q?: string;
}

/** Where the previous logbook page ended (newest first). */
export interface DrinkCursor {
  at: number;
  id: number;
}

export interface DrinkTotals {
  count: number;
  alcoholMg: number;
  energy: Energy;
  /** Drinking sessions among the matching drinks (no pause of `SESSION_GAP_MS`). */
  sessions: number;
}

function filterSql(userId: string, f: DrinkFilter): { where: string; params: (string | number)[] } {
  const clauses = ["user_id = ?"];
  const params: (string | number)[] = [userId];
  if (f.from !== undefined) {
    clauses.push("created_at >= ?");
    params.push(f.from);
  }
  if (f.to !== undefined) {
    clauses.push("created_at < ?");
    params.push(f.to);
  }
  if (f.q) {
    // LIKE is case-insensitive for ASCII only, which covers most product names.
    clauses.push("description LIKE ? ESCAPE '\\'");
    params.push(`%${f.q.replace(/[\\%_]/g, "\\$&")}%`);
  }
  return { where: clauses.join(" AND "), params };
}

export class Drinks {
  constructor(
    private readonly deps: Deps,
    private readonly accounts: Accounts,
    private readonly bus = new ChangeBus(),
  ) {}

  add(
    userId: string,
    mg: number,
    description: string,
    opts: { at?: number; productId?: string | null; kcal?: number | null } = {},
  ): Drink {
    const insert = this.deps.db.query(
      `INSERT INTO drinks (user_id, alcohol_mg, description, created_at, product_id, kcal) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING RETURNING *`,
    );
    const kcal = opts.kcal === undefined || opts.kcal === null ? null : Math.max(0, Math.round(opts.kcal));
    // The same drink in the same millisecond (e.g. late-logging identical drinks over 0 h)
    // would hit the natural-key constraint; nudge it by a millisecond instead.
    for (let t = opts.at ?? this.deps.now(); ; t += 1) {
      const row = insert.get(userId, mg, description, t, opts.productId ?? null, kcal) as DrinkRow | null;
      if (row) {
        this.bus.emit({ accountId: userId });
        return toDrink(row);
      }
    }
  }

  /** The drink the website logged under this key (its offline outbox sends a drink again after a lost answer). */
  byKey(userId: string, key: string): Drink | null {
    const row = this.deps.db.query("SELECT * FROM drinks WHERE user_id = ? AND client_key = ?").get(userId, key) as DrinkRow | null;
    return row ? toDrink(row) : null;
  }

  /** Notes the website's key on a drink just logged (see byKey). */
  setKey(userId: string, drinkId: number, key: string): void {
    this.deps.db.query("UPDATE drinks SET client_key = ? WHERE user_id = ? AND id = ?").run(key, userId, drinkId);
  }

  /**
   * Drinks from elsewhere (a local account of the website moving online). A drink already there
   * (same time, amount and description) is skipped, so sending the same batch again is harmless.
   * Returns how many were added.
   */
  addMany(userId: string, list: readonly Omit<Drink, "id">[]): number {
    const insert = this.deps.db.query(
      "INSERT OR IGNORE INTO drinks (user_id, alcohol_mg, description, created_at, product_id, kcal) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const added = this.deps.db.transaction(() => list.reduce((n, d) => n + insert.run(userId, d.alcoholMg, d.description, d.createdAt, d.productId, d.kcal).changes, 0))();
    if (added) this.bus.emit({ accountId: userId });
    return added;
  }

  /**
   * Logs forgotten drinks spread evenly over the last `hours`, oldest first, the same way
   * the original drinkBoozeLate did (first drink `hours` ago, last one now).
   */
  addLate(userId: string, drinks: readonly LateDrink[], hours: number) {
    const now = this.deps.now();
    const step = hours / Math.max(drinks.length - 1, 1);
    this.deps.db.transaction(() => {
      drinks.forEach((d, i) => this.add(userId, d.mg, d.description, { at: Math.round(now - (hours - step * i) * HOUR_MS) }));
    })();
  }

  last(userId: string): Drink | null {
    const row = this.deps.db
      .query("SELECT * FROM drinks WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1")
      .get(userId) as DrinkRow | null;
    return row ? toDrink(row) : null;
  }

  get(userId: string, drinkId: number): Drink | null {
    const row = this.deps.db
      .query("SELECT * FROM drinks WHERE user_id = ? AND id = ?")
      .get(userId, drinkId) as DrinkRow | null;
    return row ? toDrink(row) : null;
  }

  /** Deletes the most recent drink. Returns it, or null if there was none. */
  undoLast(userId: string): Drink | null {
    const last = this.last(userId);
    if (last) {
      this.deps.db.query("DELETE FROM drinks WHERE id = ?").run(last.id);
      this.bus.emit({ accountId: userId });
    }
    return last;
  }

  /** Deletes one of the user's drinks by id. False if it doesn't exist or belongs to someone else. */
  delete(userId: string, drinkId: number): boolean {
    const deleted = this.deps.db.query("DELETE FROM drinks WHERE user_id = ? AND id = ?").run(userId, drinkId).changes > 0;
    if (deleted) this.bus.emit({ accountId: userId });
    return deleted;
  }

  /**
   * Moves one of the user's drinks to another time. Null if it doesn't exist or belongs to someone
   * else. Nudged by a millisecond past an identical drink at that very time, as in add.
   */
  move(userId: string, drinkId: number, at: number): Drink | null {
    const update = this.deps.db.query("UPDATE OR IGNORE drinks SET created_at = ? WHERE user_id = ? AND id = ? RETURNING *");
    if (!this.get(userId, drinkId)) return null;
    for (let t = at; ; t += 1) {
      const row = update.get(t, userId, drinkId) as DrinkRow | null;
      if (row) {
        this.bus.emit({ accountId: userId });
        return toDrink(row);
      }
    }
  }

  /** Drinks since `sinceMs`, ascending. */
  since(userId: string, sinceMs: number): Drink[] {
    return (
      this.deps.db
        .query("SELECT * FROM drinks WHERE user_id = ? AND created_at > ? ORDER BY created_at, id")
        .all(userId, sinceMs) as DrinkRow[]
    ).map(toDrink);
  }

  /** Drinks from `from` (inclusive) to `to` (exclusive), ascending. */
  between(userId: string, from: number, to: number): Drink[] {
    return (
      this.deps.db
        .query("SELECT * FROM drinks WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at, id")
        .all(userId, from, to) as DrinkRow[]
    ).map(toDrink);
  }

  /**
   * The start of every hour with a drink (epoch ms), for the year review's list of years: time
   * zones' offsets are whole hours, so an hour lies in one calendar year anywhere it matters.
   */
  drinkHours(userId: string): number[] {
    const rows = this.deps.db.query("SELECT DISTINCT created_at / 3600000 AS h FROM drinks WHERE user_id = ?").all(userId) as { h: number }[];
    return rows.map((r) => r.h * HOUR_MS);
  }

  /** The logbook: matching drinks newest first, `limit` at a time, continuing after `before`. */
  page(userId: string, filter: DrinkFilter, limit: number, before?: DrinkCursor): Drink[] {
    const { where, params } = filterSql(userId, filter);
    const after = before ? " AND (created_at < ? OR (created_at = ? AND id < ?))" : "";
    const afterParams = before ? [before.at, before.at, before.id] : [];
    return (
      this.deps.db
        .query(`SELECT * FROM drinks WHERE ${where}${after} ORDER BY created_at DESC, id DESC LIMIT ?`)
        .all(...params, ...afterParams, limit) as DrinkRow[]
    ).map(toDrink);
  }

  /** The whole nights a logbook page's drinks belong to, newest first (src/lib/nights.ts). */
  nights(profile: Profile, page: readonly Drink[]): DrinkNight[] {
    if (page.length === 0) return [];
    const times = page.map((d) => d.createdAt);
    // The page may start and end in the middle of a night: out to where those really do.
    const earlier = this.deps.db.query("SELECT max(created_at) AS t FROM drinks WHERE user_id = ? AND created_at < ?");
    const later = this.deps.db.query("SELECT min(created_at) AS t FROM drinks WHERE user_id = ? AND created_at > ?");
    const edge = (query: typeof earlier, from: number) => {
      for (let t = from; ; ) {
        const next = (query.get(profile.id, t) as { t: number | null }).t;
        if (next === null || Math.abs(next - t) > SESSION_GAP_MS) return t;
        t = next;
      }
    };
    const start = edge(earlier, Math.min(...times));
    const end = edge(later, Math.max(...times));
    return nightsOf(profile, this.between(profile.id, start - EBAC_WINDOW_MS, end + 1), times, this.deps.now());
  }

  /** Totals over every drink the filter matches, not just one page. */
  totals(userId: string, filter: DrinkFilter): DrinkTotals {
    const { where, params } = filterSql(userId, filter);
    const row = this.deps.db
      .query(
        `SELECT count(*) AS count, coalesce(sum(alcohol_mg), 0) AS mg, coalesce(sum(kcal), 0) AS kcal, count(*) - count(kcal) AS unknown
         FROM drinks WHERE ${where}`,
      )
      .get(...params) as { count: number; mg: number; kcal: number; unknown: number };
    const times = this.deps.db
      .query(`SELECT created_at FROM drinks WHERE ${where} ORDER BY created_at`)
      .values(...params) as [number][];
    let sessions = 0;
    let prev = -Infinity;
    for (const [t] of times) {
      if (t - prev > SESSION_GAP_MS) sessions += 1;
      prev = t;
    }
    return { count: row.count, alcoholMg: row.mg, energy: { kcal: row.kcal, unknown: row.unknown }, sessions };
  }

  /** Latest `n` drinks with distinct descriptions, newest first (quick buttons). */
  recentUnique(userId: string, n: number, excludeDescriptionPrefixes: readonly string[] = []): Drink[] {
    return (
      this.deps.db
        .query(
          `SELECT d.* FROM drinks d
           JOIN (SELECT description, max(created_at) AS latest FROM drinks
                 WHERE user_id = ?1
                   AND NOT EXISTS (SELECT 1 FROM json_each(?2) p WHERE substr(description, 1, length(p.value)) = p.value)
                 GROUP BY description) u
             ON d.description = u.description AND d.created_at = u.latest
           WHERE d.user_id = ?1
           ORDER BY d.created_at DESC LIMIT ?3`,
        )
        .all(userId, JSON.stringify(excludeDescriptionPrefixes), n) as DrinkRow[]
    ).map(toDrink);
  }

  /** Catalogue products the user logged most recently, newest first. */
  recentProductIds(userId: string, n: number): string[] {
    return (
      this.deps.db
        .query(
          `SELECT product_id FROM drinks WHERE user_id = ? AND product_id IS NOT NULL
           GROUP BY product_id ORDER BY max(created_at) DESC LIMIT ?`,
        )
        .all(userId, n) as { product_id: string }[]
    ).map((r) => r.product_id);
  }

  /** The current session: the latest drinks with no pause of `SESSION_GAP_MS` between them (or since the last one), oldest first. */
  session(userId: string, now = this.deps.now()): Drink[] {
    const recent = this.since(userId, now - EBAC_WINDOW_MS);
    let edge = now;
    const session: Drink[] = [];
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const d = recent[i]!;
      if (edge - d.createdAt > SESSION_GAP_MS) break;
      session.push(d);
      edge = d.createdAt;
    }
    return session.reverse();
  }

  /** Energy of the current session. Null when there is no session going on. */
  sessionEnergy(userId: string, now = this.deps.now()): Energy | null {
    const session = this.session(userId, now);
    if (session.length === 0) return null;
    return {
      kcal: session.reduce((sum, d) => sum + (d.kcal ?? 0), 0),
      unknown: session.filter((d) => d.kcal === null).length,
    };
  }

  ebacFor(profile: Profile, now = this.deps.now()): Ebac {
    return estimateFor(profile, this.since(profile.id, now - EBAC_WINDOW_MS), now);
  }

  ebac(userId: string): Ebac {
    const profile = this.accounts.get(userId);
    return profile ? this.ebacFor(profile) : calculateEbac({ weight: 80, height: 175, gender: "mies" }, []);
  }

  /** Total consumption over the last `days` (or all time). */
  consumption(userId: string, days?: number) {
    const now = this.deps.now();
    const since = days ? now - days * DAY_MS : 0;
    const row = this.deps.db
      .query(
        `SELECT coalesce(sum(alcohol_mg), 0) AS mg, min(created_at) AS first, count(*) AS count,
                coalesce(sum(kcal), 0) AS kcal, count(*) - count(kcal) AS unknown
         FROM drinks WHERE user_id = ? AND created_at > ?`,
      )
      .get(userId, since) as { mg: number; first: number | null; count: number; kcal: number; unknown: number };
    const dayCount = days ?? Math.max(1, Math.ceil((now - (row.first ?? now)) / DAY_MS));
    return {
      grams: row.mg / 1000,
      count: row.count,
      dayCount: Math.max(1, dayCount),
      energy: { kcal: row.kcal, unknown: row.unknown } satisfies Energy,
    };
  }
}
