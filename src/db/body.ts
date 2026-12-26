// Body data (weight, height, gender) is stored encrypted, like names: one AES-GCM value holding
// the three as JSON, in users.body_enc and calibration_observations.body_enc. Nothing queries,
// filters or sorts by them in SQL, so the database never needs to see them; a leaked database
// file shows no one's body data without APP_SECRET.

import type { BodyProfile } from "../lib/alcomath.ts";
import type { Crypto } from "../lib/ids.ts";

type Cipher = Pick<Crypto, "seal" | "open">;
type BodyColumn = "users.body_enc" | "calibration_observations.body_enc";

/** `accountId`: whose body data it is; both columns' rows are known by it (SEALED in lib/sealed.ts). */
export function sealBody(crypto: Cipher, column: BodyColumn, accountId: string, body: BodyProfile): string {
  return crypto.seal(column, accountId, JSON.stringify({ weight: body.weight, height: body.height, gender: body.gender }));
}

export function openBody(crypto: Cipher, column: BodyColumn, accountId: string, sealed: string): BodyProfile {
  const b = JSON.parse(crypto.open(column, accountId, sealed)) as Partial<BodyProfile> | null;
  if (
    !b ||
    typeof b.weight !== "number" ||
    typeof b.height !== "number" ||
    (b.gender !== "mies" && b.gender !== "nainen")
  ) {
    throw new Error("Malformed body data");
  }
  return { weight: b.weight, height: b.height, gender: b.gender };
}
