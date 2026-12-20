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
      const rating = Number(this.deps.crypto.decrypt(r.rating_enc));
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
      .run(userId, night, this.deps.crypto.encrypt(String(rating)), now, now);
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
    return night ? this.view(body, night, null, now) : null;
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
    return [...keys]
      .sort()
      .reverse()
      .map((key) => this.view(body, nightByKey(key), ratings.get(key) ?? null, now));
  }

  private view(body: PersonBody & { id: string }, night: Night, rating: HangoverRating | null, now: number): NightView {
    const drinks = this.drinks.between(body.id, night.from - 3 * DAY_MS, night.to);
    return { night, rating, ...nightNumbers(body, drinks, night, now) };
  }
}
