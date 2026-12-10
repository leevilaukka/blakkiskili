// The research opt-in of Calibrate: a separate, explicit choice, off unless the person turns it
// on, and withdrawn by deleting the record. It is only a record of consent (the version of the
// text agreed to, and when): no measurement or other data is collected, copied or shared
// anywhere, and nothing may be until RESEARCH_COLLECTING is true. Anything that one day collects
// must check hasCurrentConsent(), so a consent to an older text (which said nothing was
// collected) never covers a newer one, and must never take measurements added before consent
// without asking.

import type { Deps } from "./index.ts";

/** The version of S.research_consent; bump it whenever that text changes. */
export const RESEARCH_CONSENT_VERSION = "1";

/** Whether research data is being collected. Nothing collects it yet. */
export const RESEARCH_COLLECTING = false;

export interface ResearchConsent {
  version: string;
  grantedAt: number;
}

export class Research {
  constructor(private readonly deps: Deps) {}

  get(userId: string): ResearchConsent | null {
    const row = this.deps.db.query("SELECT version, granted_at FROM research_consents WHERE user_id = ?").get(userId) as
      | { version: string; granted_at: number }
      | null;
    return row ? { version: row.version, grantedAt: row.granted_at } : null;
  }

  /** Records consent to `version` of the text (replacing an earlier one). False if that isn't the current text. */
  consent(userId: string, version: string): boolean {
    if (version !== RESEARCH_CONSENT_VERSION) return false;
    this.deps.db
      .query(
        `INSERT INTO research_consents (user_id, version, granted_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, granted_at = excluded.granted_at`,
      )
      .run(userId, version, this.deps.now());
    return true;
  }

  /** Withdraws consent: the record is deleted. False if there was none. */
  withdraw(userId: string): boolean {
    return this.deps.db.query("DELETE FROM research_consents WHERE user_id = ?").run(userId).changes > 0;
  }

  /** Consented to the current text. */
  hasCurrentConsent(userId: string): boolean {
    return this.get(userId)?.version === RESEARCH_CONSENT_VERSION;
  }
}
