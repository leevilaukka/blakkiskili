// Multi-step input state ("the next text message is a weight"), persisted in SQLite so a
// restart mid-flow doesn't lose it. One flow per user at a time. Stored encrypted: registration
// keeps the body data typed so far here.

import type { Gender } from "../lib/alcomath.ts";
import type { CustomKind } from "../lib/servings.ts";
import { DAY_MS } from "../lib/units.ts";
import type { SignupSource } from "../../shared/api.ts";
import type { Deps } from "./index.ts";

export type PendingState =
  | { kind: "register"; step: "weight" | "height" | "gender" | "terms"; weight?: number; height?: number; gender?: Gender; /** Where they came from, when the site's link to the bot said (only counted, once the account is made). */ source?: SignupSource }
  | { kind: "customDrink" }
  | { kind: "late"; hours?: number; drinks: { cl: number; vol: number }[] }
  | { kind: "editWeight" }
  | { kind: "editHeight" }
  | { kind: "editName" }
  | { kind: "consumptionDays" }
  | { kind: "productSearch" }
  | { kind: "productAmount"; drinkId: string }
  | {
      // Adding (or editing) the product of a barcode Alko doesn't know: name, then size and ABV, then energy.
      kind: "customProduct";
      ean: string;
      productKind: CustomKind;
      step: "name" | "amount" | "kcal";
      name?: string;
      sizeL?: number;
      abv?: number;
    }
  // "Ilmoita virheestä" on a user-added product: the next message is the report.
  | { kind: "productReport"; ean: string }
  | { kind: "import"; step: "terms" | "files"; waitingDrinkFiles?: string[] };

const TTL_MS = DAY_MS;

export class Pending {
  constructor(private readonly deps: Deps) {}

  get(userId: string): PendingState | null {
    const row = this.deps.db
      .query("SELECT state, updated_at FROM pending WHERE user_id = ?")
      .get(userId) as { state: string; updated_at: number } | null;
    if (!row) return null;
    if (row.updated_at < this.deps.now() - TTL_MS) {
      this.clear(userId);
      return null;
    }
    return JSON.parse(this.deps.crypto.open("pending.state", userId, row.state)) as PendingState;
  }

  set(userId: string, state: PendingState) {
    this.deps.db
      .query(
        `INSERT INTO pending (user_id, state, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
      )
      .run(userId, this.deps.crypto.seal("pending.state", userId, JSON.stringify(state)), this.deps.now());
  }

  clear(userId: string) {
    this.deps.db.query("DELETE FROM pending WHERE user_id = ?").run(userId);
  }

  /**
   * Deletes what was left unfinished a day ago (get() does it only when the same person returns):
   * a registration holds the body data of someone who never accepted the terms. Returns how many.
   */
  prune(): number {
    return this.deps.db.query("DELETE FROM pending WHERE updated_at < ?").run(this.deps.now() - TTL_MS).changes;
  }
}
