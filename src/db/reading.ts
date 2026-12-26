// What a breathalyzer showed is stored encrypted, like body data (body.ts): one AES-GCM value
// holding the reading, its ‰ and the device as JSON, in calibration_observations.reading_enc. Only
// when it was measured is readable, as the readings are listed by it.

import { isBacUnit, type BacUnit } from "../lib/calibration.ts";
import type { Crypto } from "../lib/ids.ts";

type Cipher = Pick<Crypto, "seal" | "open">;
const COLUMN = "calibration_observations.reading_enc";

export interface Reading {
  /** As the device showed it, in `unit`. */
  value: number;
  unit: BacUnit;
  /** The mg/l → ‰ conversion used; null for other units. */
  breathRatio: number | null;
  permille: number;
  deviceMaker: string | null;
  deviceModel: string | null;
}

export function sealReading(crypto: Cipher, accountId: string, r: Reading): string {
  return crypto.seal(
    COLUMN,
    accountId,
    JSON.stringify({ value: r.value, unit: r.unit, breathRatio: r.breathRatio, permille: r.permille, deviceMaker: r.deviceMaker, deviceModel: r.deviceModel } satisfies Reading),
  );
}

export function openReading(crypto: Cipher, accountId: string, sealed: string): Reading {
  const r = JSON.parse(crypto.open(COLUMN, accountId, sealed)) as Partial<Reading> | null;
  if (!r || typeof r.value !== "number" || typeof r.permille !== "number" || !isBacUnit(r.unit)) throw new Error("Malformed breathalyzer reading");
  return { value: r.value, unit: r.unit, breathRatio: r.breathRatio ?? null, permille: r.permille, deviceMaker: r.deviceMaker ?? null, deviceModel: r.deviceModel ?? null };
}
