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

/** The site dates a waiting drink at most a week back (api/drinks.ts): after this, its key can't come again. */
const DELETED_KEY_MS = 8 * DAY_MS;
/** Of one account at most; far more than an outbox holds, and a flood of made-up keys stays small. */
const DELETED_KEYS_MAX = 200;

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
   * Takes back what the website logged under `key`, now or later: the drink may still be on its way
   * here, and must then not be logged. False if there was none.
   */
  deleteByKey(userId: string, key: string): boolean {
    return this.deps.db.transaction(() => {
      this.keepDeletedKey(userId, key);
      const drink = this.byKey(userId, key);
      return !!drink && this.delete(userId, drink.id);
    })();
  }

  /** Whether the drink of this key was deleted (byKey no longer knows it): it isn't logged again. */
  wasDeleted(userId: string, key: string): boolean {
    return this.deps.db.query("SELECT 1 FROM deleted_drink_keys WHERE user_id = ? AND client_key = ?").get(userId, key) !== null;
  }

  private keepDeletedKey(userId: string, key: string): void {
    const { db } = this.deps;
    db.query("INSERT INTO deleted_drink_keys (user_id, client_key, deleted_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET deleted_at = excluded.deleted_at").run(userId, key, this.deps.now());
    db.query(
      `DELETE FROM deleted_drink_keys WHERE user_id = ?1 AND client_key IN
       (SELECT client_key FROM deleted_drink_keys WHERE user_id = ?1 ORDER BY deleted_at DESC LIMIT -1 OFFSET ${DELETED_KEYS_MAX})`,
    ).run(userId);
  }

  /** Forgets deleted drinks' keys the outbox can't send any more. Returns how many. */
  pruneDeletedKeys(): number {
    return this.deps.db.query("DELETE FROM deleted_drink_keys WHERE deleted_at < ?").run(this.deps.now() - DELETED_KEY_MS).changes;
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
    if (last) this.delete(userId, last.id);
    return last;
  }

  /** Deletes one of the user's drinks by id. False if it doesn't exist or belongs to someone else. */
  delete(userId: string, drinkId: number): boolean {
    const deleted = this.deps.db.transaction(() => {
      const row = this.deps.db.query("DELETE FROM drinks WHERE user_id = ? AND id = ? RETURNING client_key").get(userId, drinkId) as { client_key: string | null } | null;
      if (row?.client_key) this.keepDeletedKey(userId, row.client_key);
      return row !== null;
    })();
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
    // The page may start and end in the middle of a night: out to where those really do. One query each
    // way, read only as far as the night goes (one per drink was thousands on an imported history).
    const earlier = this.deps.db.query("SELECT created_at AS t FROM drinks WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC");
    const later = this.deps.db.query("SELECT created_at AS t FROM drinks WHERE user_id = ? AND created_at > ? ORDER BY created_at");
    const edge = (query: typeof earlier, from: number) => {
      let t = from;
      for (const next of query.iterate(profile.id, from) as Iterable<{ t: number }>) {
        if (Math.abs(next.t - t) > SESSION_GAP_MS) break;
        t = next.t;
      }
      return t;
    };
    const start = edge(earlier, Math.min(...times));
    const end = edge(later, Math.max(...times));
    // A search's page can span years: only what nightsOf needs of each drink.
    const rows = this.deps.db
      .query("SELECT created_at, alcohol_mg, kcal FROM drinks WHERE user_id = ? AND created_at >= ? AND created_at <= ? ORDER BY created_at, id")
      .values(profile.id, start - EBAC_WINDOW_MS, end) as [number, number, number | null][];
    const drinks = rows.map(([createdAt, alcoholMg, kcal]) => ({ createdAt, alcoholMg, kcal }));
    return nightsOf(profile, drinks, times, this.deps.now());
  }

  /**
   * Totals over every drink the filter matches, not just one page. Read once, a row at a time: finding
   * the sessions in SQL (lag(), or a look at the drink before each) took two to three times as long
   * (`bun run scripts/bench.ts logbook`).
   */
  totals(userId: string, filter: DrinkFilter): DrinkTotals {
    const { where, params } = filterSql(userId, filter);
    const rows = this.deps.db
      .query(`SELECT created_at, alcohol_mg, kcal FROM drinks WHERE ${where} ORDER BY created_at`)
      .iterate(...params) as Iterable<Pick<DrinkRow, "created_at" | "alcohol_mg" | "kcal">>;
    const totals: DrinkTotals = { count: 0, alcoholMg: 0, energy: { kcal: 0, unknown: 0 }, sessions: 0 };
    let prev = -Infinity;
    for (const { created_at, alcohol_mg, kcal } of rows) {
      totals.count += 1;
      totals.alcoholMg += alcohol_mg;
      if (kcal === null) totals.energy.unknown += 1;
      else totals.energy.kcal += kcal;
      if (created_at - prev > SESSION_GAP_MS) totals.sessions += 1;
      prev = created_at;
    }
    return totals;
  }

  /**
   * Latest `n` drinks with distinct descriptions, newest first (quick buttons). Goes back only until
   * they are found: this and recentProductIds (every key pressed in a product search) used to go
   * through all the person had ever drunk.
   */
  recentUnique(userId: string, n: number, excludeDescriptionPrefixes: readonly string[] = []): Drink[] {
    const rows = this.deps.db.query("SELECT * FROM drinks WHERE user_id = ? ORDER BY created_at DESC, id DESC").iterate(userId) as Iterable<DrinkRow>;
    const found = new Map<string, Drink>();
    for (const row of rows) {
      if (found.has(row.description) || excludeDescriptionPrefixes.some((p) => row.description.startsWith(p))) continue;
      found.set(row.description, toDrink(row));
      if (found.size >= n) break;
    }
    return [...found.values()];
  }

  /** Catalogue products the user logged most recently, newest first. */
  recentProductIds(userId: string, n: number): string[] {
    const rows = this.deps.db
      .query("SELECT product_id FROM drinks WHERE user_id = ? AND product_id IS NOT NULL ORDER BY created_at DESC, id DESC")
      .iterate(userId) as Iterable<{ product_id: string }>;
    const ids = new Set<string>();
    for (const { product_id } of rows) {
      ids.add(product_id);
      if (ids.size >= n) break;
    }
    return [...ids];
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
