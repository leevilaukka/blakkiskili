// Restrictions on misbehaving accounts, set by admins on /admin (src/server/api/admin.ts).
//
//   all       the account can't use the bots or the website. Exporting and deleting its data,
//             and the help, terms and privacy texts, still work (isSuspensionExempt in
//             src/bot/restricted.ts, `whileSuspended` routes on the website).
//   products  no adding or changing user-added barcode products (removing their own still works).
//   reports   no "Ilmoita virheestä" reports on user-added products, and no feedback (feedback.ts).
//
// Keyed by account, so every login of the account is covered. A restriction lasts until a time,
// or until an admin lifts it; ended ones are deleted by prune(). No reason is stored. Flooding is
// handled separately and automatically, in memory (RateLimiter's cooldowns).

import type { Deps } from "./index.ts";

export const RESTRICTION_SCOPES = ["all", "products", "reports"] as const;
export type RestrictionScope = (typeof RESTRICTION_SCOPES)[number];
export const isRestrictionScope = (s: unknown): s is RestrictionScope => typeof s === "string" && (RESTRICTION_SCOPES as readonly string[]).includes(s);

/** The longest a timed restriction may be set for; longer ones are set until lifted. */
export const RESTRICTION_MAX_MS = 365 * 86_400_000;

export interface Restriction {
  scope: RestrictionScope;
  /** Epoch ms; null until an admin lifts it. */
  until: number | null;
  createdAt: number;
}

export interface AccountRestriction extends Restriction {
  accountId: string;
}

interface Row {
  user_id: string;
  scope: RestrictionScope;
  until: number | null;
  created_at: number;
}

const fromRow = (r: Row): AccountRestriction => ({ accountId: r.user_id, scope: r.scope, until: r.until, createdAt: r.created_at });

/** The one that lasts longer (null is forever). */
const longer = (a: Restriction, b: Restriction) => (a.until === null ? a : b.until === null ? b : a.until >= b.until ? a : b);

export class Restrictions {
  constructor(private readonly deps: Deps) {}

  /** The account's restrictions in force now. */
  forAccount(accountId: string): Restriction[] {
    return (
      this.deps.db
        .query("SELECT * FROM account_restrictions WHERE user_id = ? AND (until IS NULL OR until > ?) ORDER BY scope")
        .all(accountId, this.deps.now()) as Row[]
    ).map(({ scope, until, created_at }) => ({ scope, until, createdAt: created_at }));
  }

  /**
   * What stops the account from doing `scope`'s thing now: its `all` restriction or the scope's
   * own, whichever lasts longer; null when nothing does. `blocking(id, "all")` is the suspension.
   */
  blocking(accountId: string, scope: RestrictionScope): Restriction | null {
    const found = this.forAccount(accountId).filter((r) => r.scope === scope || r.scope === "all");
    if (scope === "all") return found[0] ?? null;
    return found.length === 0 ? null : found.reduce(longer);
  }

  /**
   * Sets (or replaces) the account's restriction for `scope`, until `until` (null: until lifted).
   * False when there is no such account, or `until` has already passed.
   */
  set(accountId: string, scope: RestrictionScope, until: number | null): boolean {
    const now = this.deps.now();
    if (until !== null && until <= now) return false;
    if (!this.deps.db.query("SELECT 1 FROM users WHERE id = ?").get(accountId)) return false;
    this.deps.db
      .query(
        `INSERT INTO account_restrictions (user_id, scope, until, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, scope) DO UPDATE SET until = excluded.until, created_at = excluded.created_at`,
      )
      .run(accountId, scope, until, now);
    return true;
  }

  /** Lifts the restriction; whether there was one in force. */
  lift(accountId: string, scope: RestrictionScope): boolean {
    const now = this.deps.now();
    return (
      this.deps.db.query("DELETE FROM account_restrictions WHERE user_id = ? AND scope = ? AND (until IS NULL OR until > ?)").run(accountId, scope, now)
        .changes > 0
    );
  }

  /** Every restriction in force, the newest first (the admin page). */
  list(): AccountRestriction[] {
    return (
      this.deps.db
        .query("SELECT * FROM account_restrictions WHERE until IS NULL OR until > ? ORDER BY created_at DESC, user_id, scope")
        .all(this.deps.now()) as Row[]
    ).map(fromRow);
  }

  /** Deletes the restrictions that have ended; how many. */
  prune(): number {
    return this.deps.db.query("DELETE FROM account_restrictions WHERE until IS NOT NULL AND until <= ?").run(this.deps.now()).changes;
  }
}
