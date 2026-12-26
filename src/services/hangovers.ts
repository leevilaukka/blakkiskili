import type { PersonBody } from "../lib/bac.ts";
import {
  isHangoverRating,
  nightByKey,
  nightNumbers,
  nightOf,
  nightToAsk,
  RECENT_DAYS,
  type HangoverRating,
  type Night,
  type NightNumbers,
} from "../lib/hangover.ts";
import { DAY_MS } from "../lib/units.ts";
import type { Drinks } from "./drinks.ts";
import { readWindows, type DrinkWindow } from "./drinkwindows.ts";
import type { Deps } from "./index.ts";

export interface RatedNightRow {
  night: string;
  rating: HangoverRating;
  createdAt: number;
  updatedAt: number;
}

export interface NightView extends NightNumbers {
  night: Night;
  rating: HangoverRating | null;
}

/** The drinks a night's numbers need: its own and those of the 3 days before it (the estimate's window). */
const windowOf = (night: Night): DrinkWindow => ({ from: night.from - 3 * DAY_MS, to: night.to });

/**
 * The morning after (lib/hangover.ts): ratings of how a night felt, stored encrypted, and the
 * nights' numbers worked out from the drinks when asked. Only the person sees them.
 */
export class Hangovers {
  constructor(
    private readonly deps: Deps,
    private readonly drinks: Drinks,
  ) {}

  ratings(userId: string): RatedNightRow[] {
    const rows = this.deps.db
      .query("SELECT night, rating_enc, created_at, updated_at FROM hangovers WHERE user_id = ? ORDER BY night DESC")
      .all(userId) as { night: string; rating_enc: string; created_at: number; updated_at: number }[];
    return rows.flatMap((r) => {
      const rating = Number(this.deps.crypto.open("hangovers.rating_enc", `${userId}:${r.night}`, r.rating_enc));
      return isHangoverRating(rating) ? [{ night: r.night, rating, createdAt: r.created_at, updatedAt: r.updated_at }] : [];
    });
  }

  private rated(userId: string, night: string): boolean {
    return !!this.deps.db.query("SELECT 1 FROM hangovers WHERE user_id = ? AND night = ?").get(userId, night);
  }

  /** Rates a night (again). False for a night that hasn't begun. */
  rate(userId: string, night: string, rating: HangoverRating): boolean {
    const now = this.deps.now();
    if (nightByKey(night).from > now) return false;
    this.deps.db
      .query(
        `INSERT INTO hangovers (user_id, night, rating_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, night) DO UPDATE SET rating_enc = excluded.rating_enc, updated_at = excluded.updated_at`,
      )
      .run(userId, night, this.deps.crypto.seal("hangovers.rating_enc", `${userId}:${night}`, String(rating)), now, now);
    return true;
  }

  remove(userId: string, night: string): boolean {
    return this.deps.db.query("DELETE FROM hangovers WHERE user_id = ? AND night = ?").run(userId, night).changes > 0;
  }

  /** The night the home page asks about now, with its numbers, or null. */
  prompt(body: PersonBody & { id: string }): NightView | null {
    const now = this.deps.now();
    const recent = this.drinks.since(body.id, now - 2 * DAY_MS);
    const night = nightToAsk(recent, now, (key) => this.rated(body.id, key));
    return night ? this.views(body, [{ night, rating: null }], now)[0]! : null;
  }

  /**
   * The nights to show: every night with drinks in the last RECENT_DAYS days, and every rated
   * one, newest first.
   */
  nights(body: PersonBody & { id: string }): NightView[] {
    const now = this.deps.now();
    const ratings = new Map(this.ratings(body.id).map((r) => [r.night, r.rating]));
    const keys = new Set(ratings.keys());
    for (const d of this.drinks.since(body.id, now - RECENT_DAYS * DAY_MS)) keys.add(nightOf(d.createdAt).key);
    const nights = [...keys].sort().reverse().map((key) => ({ night: nightByKey(key), rating: ratings.get(key) ?? null }));
    return this.views(body, nights, now);
  }

  /** The nights with their numbers; the drinks of all of them are read in one query. */
  private views(body: PersonBody & { id: string }, nights: readonly Pick<NightView, "night" | "rating">[], now: number): NightView[] {
    const drinksIn = readWindows(this.deps.db, body.id, nights.map((n) => windowOf(n.night)));
    return nights.map((n) => ({ ...n, ...nightNumbers(body, drinksIn(windowOf(n.night)), n.night, now) }));
  }
}
