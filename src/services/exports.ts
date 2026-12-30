// Downloads of all of an account's data, on the site and in the bots, counted together: one account
// gets a few an hour, and the admins hear when unusually many accounts download theirs within an
// hour, which could be someone emptying accounts they have got into. Made one at a time, the others
// waiting for their turn, so that many at once don't slow down everyone else. In memory only.

import { HOUR_MS } from "../lib/units.ts";
import type { Accounts } from "./accounts.ts";
import type { Deps } from "./index.ts";

/** Per account in an hour. Enough for both formats and some trying again. */
export const EXPORTS_PER_HOUR = 5;
/** This many accounts in an hour is worth a message to the admins. */
export const EXPORT_ALERT_ACCOUNTS = 10;

export class Exports {
  /** When each account's exports of the last hour were made. */
  private readonly made = new Map<string, number[]>();
  /** Settles when the last export in the queue is done; never rejects. */
  private last: Promise<unknown> = Promise.resolve();
  /** Many accounts downloaded their data within an hour (set in src/index.ts); called for each one after that too. */
  onMany?: (accounts: number) => void;

  constructor(
    private readonly deps: Deps,
    private readonly accounts: Accounts,
  ) {}

  /** The original bot's CSV files (Accounts.exportCsvZip); null when there is no account. */
  csvZip(accountId: string, telegramUserId: number) {
    return this.counted(accountId, () => this.accounts.exportCsvZip(accountId, telegramUserId));
  }

  /** Everything stored (Accounts.exportGdprZip); null when there is no account. */
  gdprZip(accountId: string) {
    return this.counted(accountId, () => this.accounts.exportGdprZip(accountId));
  }

  private async counted<T>(accountId: string, make: () => Promise<T | null>): Promise<T | null | "too_many"> {
    const now = this.deps.now();
    for (const [id, times] of this.made) if (now - times.at(-1)! >= HOUR_MS) this.made.delete(id);
    const times = (this.made.get(accountId) ?? []).filter((t) => now - t < HOUR_MS);
    if (times.length >= EXPORTS_PER_HOUR) return "too_many";
    // Counted before it is made, so several at once don't all get through.
    this.made.set(accountId, [...times, now]);
    const turn = this.last.then(make);
    this.last = turn.catch(() => {}); // one that fails doesn't stop the next
    const archive = await turn;
    if (archive === null) {
      this.made.delete(accountId);
      return null;
    }
    if (this.made.size >= EXPORT_ALERT_ACCOUNTS) this.onMany?.(this.made.size);
    return archive;
  }
}
