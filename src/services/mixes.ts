import { MAX_MIXES, mixTotals, parseParts, type MixPart, type MixRecipe } from "../lib/mix.ts";
import type { Crypto } from "../lib/ids.ts";
import type { Deps } from "./index.ts";

/** A saved mixed drink: its recipe, and what logging it adds (worked out when saved). */
export interface Mix extends MixRecipe {
  id: number;
  alcoholMg: number;
  kcal: number | null;
  cl: number;
}

interface MixRow {
  id: number;
  name_enc: string;
  parts_enc: string;
  alcohol_mg: number;
  kcal: number | null;
}

function toMix(crypto: Crypto, userId: string, r: MixRow): Mix | null {
  const parts = parseParts(crypto.open("mixes.parts_enc", userId, r.parts_enc));
  if (!parts) return null;
  return { id: r.id, name: crypto.open("mixes.name_enc", userId, r.name_enc), parts, alcoholMg: r.alcohol_mg, kcal: r.kcal, cl: mixTotals(parts).cl };
}

export type SaveMixResult = { result: "saved"; mix: Mix } | { result: "full" } | { result: "not_found" };

/** Mixed drinks (lib/mix.ts): saved per account, logged as one drink. Only their maker sees them;
 * the name and the parts are stored encrypted. */
export class Mixes {
  constructor(private readonly deps: Deps) {}

  list(userId: string): Mix[] {
    const rows = this.deps.db.query("SELECT id, name_enc, parts_enc, alcohol_mg, kcal FROM mixes WHERE user_id = ? ORDER BY created_at, id").all(userId) as MixRow[];
    return rows.map((r) => toMix(this.deps.crypto, userId, r)).filter((m): m is Mix => m !== null);
  }

  get(userId: string, id: number): Mix | null {
    const row = this.deps.db.query("SELECT id, name_enc, parts_enc, alcohol_mg, kcal FROM mixes WHERE user_id = ? AND id = ?").get(userId, id) as MixRow | null;
    return row ? toMix(this.deps.crypto, userId, row) : null;
  }

  /** A new mix (`id` undefined) or a change to one; the recipe must have passed checkMix. */
  save(userId: string, recipe: MixRecipe, id?: number): SaveMixResult {
    const t = mixTotals(recipe.parts);
    const name = this.deps.crypto.seal("mixes.name_enc", userId, recipe.name);
    const parts = this.deps.crypto.seal("mixes.parts_enc", userId, JSON.stringify(recipe.parts satisfies MixPart[]));
    const now = this.deps.now();
    return this.deps.db.transaction((): SaveMixResult => {
      let mixId = id;
      if (mixId === undefined) {
        const { n } = this.deps.db.query("SELECT count(*) AS n FROM mixes WHERE user_id = ?").get(userId) as { n: number };
        if (n >= MAX_MIXES) return { result: "full" };
        mixId = (
          this.deps.db
            .query("INSERT INTO mixes (user_id, name_enc, parts_enc, alcohol_mg, kcal, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
            .get(userId, name, parts, t.alcoholMg, t.kcal, now, now) as { id: number }
        ).id;
      } else {
        const changed = this.deps.db
          .query("UPDATE mixes SET name_enc = ?, parts_enc = ?, alcohol_mg = ?, kcal = ?, updated_at = ? WHERE user_id = ? AND id = ?")
          .run(name, parts, t.alcoholMg, t.kcal, now, userId, mixId).changes;
        if (!changed) return { result: "not_found" };
      }
      return { result: "saved", mix: this.get(userId, mixId)! };
    })();
  }

  remove(userId: string, id: number): boolean {
    return this.deps.db.query("DELETE FROM mixes WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
  }
}
