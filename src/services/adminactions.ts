// What admins do with their rights, on /admin, the barcode pages and in the bots, told as it
// happens to whoever listens: src/index.ts sends it to every admin (src/bot/adminnotice.ts), so a
// lookup or a change nobody meant doesn't go unseen. Nothing is stored.

import type { RestrictionScope } from "./restrictions.ts";

export type AdminAction =
  /** Looked an account up by a login's id; never whose. */
  | { kind: "find"; found: boolean }
  | { kind: "restrict"; scope: RestrictionScope; until: number | null }
  | { kind: "lift"; scope: RestrictionScope }
  | { kind: "verify" | "unverify" }
  /** Looked a group up by its link, or changed how many members it takes; never which group. */
  | { kind: "find_group"; found: boolean }
  | { kind: "group_limit"; limit: number }
  /** Marked a problem or an idea someone sent as handled. */
  | { kind: "feedback_cleared" }
  /** Someone else's barcode product; an admin's own needs no rights. */
  | { kind: "product_edit" | "product_delete" | "reports_cleared"; name: string; ean: string };

export class AdminActions {
  on?: (adminId: string, action: AdminAction) => void;

  record(adminId: string, action: AdminAction): void {
    this.on?.(adminId, action);
  }
}
