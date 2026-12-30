// The database's encrypted columns, and the format of the values in them. A value is sealed for its
// place: column and row. Services call Crypto.seal and Crypto.open (ids.ts) with both.
//
//   format 1:  v1.<key id>.<iv>.<tag>.<body>    each part base64url
//
//   - AES-256-GCM under a key of its own per purpose, all derived from the data secret (HKDF).
//     The key id says which secret, so that the secret can be changed one day.
//   - The column and the row's key are authenticated with it (AAD): a value moved to another
//     column or another person's row doesn't open.
//   - Padded to a multiple of the column's block.
//
//   format 0:  <iv>.<tag>.<body>                the first one, under one key for every column
//
// Format 1 is written, and migration 58 sealed what was there again in it. Format 0 can still be
// read: old migrations write it, and so does the release before that one, if we go back to it.
// (Forward again after that: append a migration that runs resealAll once more.) A new format needs
// two releases too, one that reads it and then one that writes it (WRITES_FORMAT), or the second
// couldn't be rolled back.

/** What a key is for. */
export type Purpose = "names" | "body" | "notes" | "contact" | "groups" | "push" | "pending";

interface Column {
  purpose: Purpose;
  /** Bytes the plaintext is padded to a multiple of. */
  block: number;
  /** SQL for the row's key as `seal` and `open` are given it: never a rowid (VACUUM may renumber it). */
  row: string;
}

/**
 * Every encrypted column, as table.column. A new one goes here: test/sealed.test.ts finds the
 * `_enc` columns that don't. Rows whose id isn't known before the insert are bound to their
 * account, which is what must not get mixed up. Purposes, columns and row keys are part of
 * what is stored: changing one makes that column's values unreadable.
 */
export const SEALED = {
  "users.name_enc": { purpose: "names", block: 64, row: "id" },
  "users.full_name_enc": { purpose: "names", block: 64, row: "id" },
  "users.body_enc": { purpose: "body", block: 64, row: "id" },
  "identities.name_enc": { purpose: "names", block: 64, row: "id" },
  "identities.full_name_enc": { purpose: "names", block: 64, row: "id" },
  "identities.contact_enc": { purpose: "contact", block: 64, row: "id" },
  "groups.name_enc": { purpose: "groups", block: 64, row: "id" },
  "groups.chat_enc": { purpose: "contact", block: 64, row: "id" },
  "groups.guild_enc": { purpose: "contact", block: 64, row: "id" },
  "groups.note_enc": { purpose: "notes", block: 256, row: "id" },
  "group_jams.code_enc": { purpose: "groups", block: 64, row: "code_hash" },
  "group_jams.name_enc": { purpose: "groups", block: 64, row: "code_hash" },
  "push_subscriptions.endpoint_enc": { purpose: "push", block: 256, row: "endpoint_hash" },
  "push_subscriptions.p256dh_enc": { purpose: "push", block: 64, row: "endpoint_hash" },
  "push_subscriptions.auth_enc": { purpose: "push", block: 64, row: "endpoint_hash" },
  "calibration_observations.reading_enc": { purpose: "body", block: 256, row: "user_id" },
  "calibration_observations.notes_enc": { purpose: "notes", block: 256, row: "user_id" },
  "calibration_observations.body_enc": { purpose: "body", block: 64, row: "user_id" },
  "bac_model_history.params_enc": { purpose: "body", block: 128, row: "user_id || ':' || from_at" },
  "hangovers.rating_enc": { purpose: "body", block: 64, row: "user_id || ':' || night" },
  "mixes.name_enc": { purpose: "notes", block: 64, row: "user_id" },
  "mixes.parts_enc": { purpose: "notes", block: 256, row: "user_id" },
  "custom_product_reports.message_enc": { purpose: "notes", block: 256, row: "ean || ':' || reported_by" },
  "feedback.content_enc": { purpose: "notes", block: 256, row: "user_id" },
  "api_tokens.name_enc": { purpose: "names", block: 64, row: "token_hash" },
  "pending.state": { purpose: "pending", block: 256, row: "user_id" },
} as const satisfies Record<string, Column>;

export type SealedColumn = keyof typeof SEALED;
export type SealFormat = 0 | 1;

/** What this release writes. */
export const WRITES_FORMAT: SealFormat = 1;

export const VERSION_1 = "v1";

/** Authenticated with the value: where it belongs. No column name has a line break. */
export const placeOf = (column: SealedColumn, row: string) => Buffer.from(`${column}\n${row}`, "utf8");

/** 0x80 and then zeros up to a multiple of `block`: always at least one byte, so it can be taken off again. */
export function pad(plain: Buffer, block: number): Buffer {
  const out = Buffer.alloc((Math.floor(plain.length / block) + 1) * block);
  plain.copy(out);
  out[plain.length] = 0x80;
  return out;
}

export function unpad(padded: Buffer): Buffer {
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (end < 0 || padded[end] !== 0x80) throw new Error("Malformed encrypted value");
  return padded.subarray(0, end);
}
