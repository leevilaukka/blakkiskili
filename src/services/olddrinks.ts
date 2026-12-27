// Old drinks deleted automatically, for accounts that chose an age for it (users.delete_old_months;
// off for everyone else). The breathalyzer readings and the mornings' ratings of the same time go
// too: they are compared with the drinks before them, so without those the personal model would be
// fitted to wrong numbers.

import { type OldDrinksCounts, type OldDrinksMonths, isOldDrinksMonths } from "../../shared/olddrinks.ts";
import { nightOf } from "../lib/hangover.ts";
import { EBAC_WINDOW_MS } from "../lib/nights.ts";
import { DAY_MS } from "../lib/units.ts";
import type { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";

/**
 * How much later than the readings and ratings the drinks go: the oldest night that is kept begins
 * up to a day before the limit, and its estimate needs the drinks of the 3 days before it.
 */
export const DRINKS_LATER_MS = EBAC_WINDOW_MS + DAY_MS;

/** `months` calendar months before `now`; on a shorter month's last day when it has no such day. */
export function monthsBefore(now: number, months: number): number {
  const d = new Date(now);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.getTime();
}

const TABLES = [
  ["drinks", "FROM drinks WHERE user_id = ? AND created_at < ?"],
  ["readings", "FROM calibration_observations WHERE user_id = ? AND measured_at < ?"],
  ["mornings", "FROM hangovers WHERE user_id = ? AND night < ?"],
] as const;

export class OldDrinks {
  constructor(
    private readonly deps: Deps,
    private readonly bus: ChangeBus,
  ) {}

  /** The age the account chose; null: nothing is deleted. */
  get(userId: string): OldDrinksMonths | null {
    const row = this.deps.db.query("SELECT delete_old_months AS months FROM users WHERE id = ?").get(userId) as { months: number | null } | null;
    return isOldDrinksMonths(row?.months) ? row.months : null;
  }

  private limits(months: OldDrinksMonths) {
    const limit = monthsBefore(this.deps.now(), months);
    return { drinks: limit - DRINKS_LATER_MS, readings: limit, mornings: nightOf(limit).key };
  }

  /** What choosing `months` would delete now. */
  due(userId: string, months: OldDrinksMonths): OldDrinksCounts {
    const limits = this.limits(months);
    const counts: OldDrinksCounts = { drinks: 0, readings: 0, mornings: 0 };
    for (const [what, from] of TABLES) counts[what] = (this.deps.db.query(`SELECT count(*) AS n ${from}`).get(userId, limits[what]) as { n: number }).n;
    return counts;
  }

  /** Chooses the age and deletes at once what is older; null turns it off and deletes nothing. */
  set(userId: string, months: OldDrinksMonths | null): OldDrinksCounts {
    this.deps.db.query("UPDATE users SET delete_old_months = ? WHERE id = ?").run(months, userId);
    const deleted = months === null ? { drinks: 0, readings: 0, mornings: 0 } : this.deleteOld(userId, months);
    this.bus.emit({ accountId: userId });
    return deleted;
  }

  private deleteOld(userId: string, months: OldDrinksMonths): OldDrinksCounts {
    const limits = this.limits(months);
    const deleted: OldDrinksCounts = { drinks: 0, readings: 0, mornings: 0 };
    this.deps.db.transaction(() => {
      for (const [what, from] of TABLES) deleted[what] = this.deps.db.query(`DELETE ${from}`).run(userId, limits[what]).changes;
    })();
    return deleted;
  }

  /** What has grown too old since, on every account that chose an age. Returns the totals. */
  purge(): OldDrinksCounts & { accounts: number } {
    const total = { accounts: 0, drinks: 0, readings: 0, mornings: 0 };
    const rows = this.deps.db.query("SELECT id, delete_old_months AS months FROM users WHERE delete_old_months IS NOT NULL").all() as { id: string; months: number }[];
    for (const { id, months } of rows) {
      if (!isOldDrinksMonths(months)) continue;
      const n = this.deleteOld(id, months);
      if (n.drinks + n.readings + n.mornings === 0) continue;
      this.bus.emit({ accountId: id });
      total.accounts += 1;
      total.drinks += n.drinks;
      total.readings += n.readings;
      total.mornings += n.mornings;
    }
    return total;
  }
}
