// Telegram's signed sign-ins (the login page's result, the Mini App's launch data), each good for one
// browser. The signature stays valid for minutes, or an hour, so a copy of one would otherwise sign
// in whoever holds it too. In memory only: after a restart what was used before is forgotten.

export class UsedLogins {
  readonly #used = new Map<string, { by: string | null; expiresAt: number }>();

  constructor(
    private readonly now: () => number,
    private readonly max = 50_000,
  ) {}

  /**
   * Takes the sign-in with this signature, valid until `expiresAt`. False when it was already used,
   * unless by the same browser (`by`; null: never again).
   */
  use(signature: string, expiresAt: number, by: string | null = null): boolean {
    const before = this.#used.get(signature);
    if (before && before.expiresAt > this.now()) return by !== null && before.by === by;
    if (this.#used.size >= this.max) this.#prune();
    this.#used.set(signature, { by, expiresAt });
    return true;
  }

  #prune() {
    const now = this.now();
    for (const [signature, u] of this.#used) if (u.expiresAt <= now) this.#used.delete(signature);
    // Still full: the oldest go first. Only Telegram can sign one, so this takes as many real sign-ins.
    for (const signature of this.#used.keys()) {
      if (this.#used.size < this.max) break;
      this.#used.delete(signature);
    }
  }
}
