// Problems and ideas people send to the admins from the website's settings. Kept, encrypted, until
// an admin has handled one (or for KEEP_DAYS); the admins read the message, never who sent it.

import { DAY_MS } from "../lib/units.ts";
import type { AdminActions } from "./adminactions.ts";
import type { Deps } from "./index.ts";
import type { Restrictions } from "./restrictions.ts";

export const FEEDBACK_KINDS = ["problem", "idea"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_MAX = 1000;
export const FEEDBACK_DETAILS_MAX = 500;
/** Unhandled ones an account may have at a time, so nobody can flood the admins. */
export const FEEDBACK_PER_ACCOUNT = 10;
/** One nobody has handled is deleted after this; the privacy text says so. */
export const FEEDBACK_KEEP_DAYS = 90;

export interface FeedbackItem {
  id: number;
  kind: FeedbackKind;
  message: string;
  /** What the page told of the browser, as it was shown to the sender; null when they left it out. */
  details: string | null;
  createdAt: number;
}

export type FeedbackResult = { ok: true } | { ok: false; reason: "invalid" | "too_many" | "restricted" };

/** Trimmed, without control characters but with its line breaks; null if empty or too long. */
export function cleanFeedback(input: string, max = FEEDBACK_MAX): string | null {
  const text = input
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\n\u200d])[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length >= 1 && [...text].length <= max ? text : null;
}

interface Row {
  id: number;
  user_id: string;
  kind: FeedbackKind;
  content_enc: string;
  created_at: number;
}

export class Feedback {
  constructor(
    private readonly deps: Deps,
    private readonly restrictions: Restrictions,
    private readonly adminActions: AdminActions,
  ) {}

  send(accountId: string, kind: FeedbackKind, rawMessage: string, rawDetails: string | null): FeedbackResult {
    if (this.restrictions.blocking(accountId, "reports")) return { ok: false, reason: "restricted" };
    const message = cleanFeedback(rawMessage);
    const details = rawDetails === null ? null : cleanFeedback(rawDetails, FEEDBACK_DETAILS_MAX);
    if (!message) return { ok: false, reason: "invalid" };
    const { db, crypto, now } = this.deps;
    const { n } = db.query("SELECT count(*) AS n FROM feedback WHERE user_id = ?").get(accountId) as { n: number };
    if (n >= FEEDBACK_PER_ACCOUNT) return { ok: false, reason: "too_many" };
    db.query("INSERT INTO feedback (user_id, kind, content_enc, created_at) VALUES (?, ?, ?, ?)").run(
      accountId,
      kind,
      crypto.seal("feedback.content_enc", accountId, JSON.stringify({ message, details })),
      now(),
    );
    return { ok: true };
  }

  /** Everything unhandled, newest first (for the admin page). */
  list(): FeedbackItem[] {
    const rows = this.deps.db.query("SELECT * FROM feedback ORDER BY created_at DESC, id DESC").all() as Row[];
    return rows.map((r) => {
      const content = JSON.parse(this.deps.crypto.open("feedback.content_enc", r.user_id, r.content_enc)) as { message: string; details: string | null };
      return { id: r.id, kind: r.kind, ...content, createdAt: r.created_at };
    });
  }

  /** An admin has handled it. False when it was gone already. */
  clear(id: number, adminId: string): boolean {
    const cleared = this.deps.db.query("DELETE FROM feedback WHERE id = ?").run(id).changes > 0;
    if (cleared) this.adminActions.record(adminId, { kind: "feedback_cleared" });
    return cleared;
  }

  /** Deletes what nobody has handled in FEEDBACK_KEEP_DAYS. Returns how many. */
  prune(): number {
    return this.deps.db.query("DELETE FROM feedback WHERE created_at <= ?").run(this.deps.now() - FEEDBACK_KEEP_DAYS * DAY_MS).changes;
  }
}
