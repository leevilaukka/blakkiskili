// Imports the CSV files produced by the original bot's /data command (and by our own /data,
// which uses the same format). Every row's `userid` must equal sha256(sender's Telegram id),
// which proves the export belongs to the person sending it.

import { isGender, isValidHeight, isValidWeight, type Accounts } from "./accounts.ts";
import { CsvLimitError, parseCsv, parseCsvHeader, unescapeFormulaGuard, type CsvRow } from "../lib/csv.ts";
import { legacyHash } from "../lib/ids.ts";
import { SINGLE_DRINK_ALCOHOL_LIMIT_MG } from "../lib/units.ts";
import type { Deps } from "./index.ts";
import type { Identities, IdentityRef } from "./identities.ts";
import { ChangeBus } from "./changebus.ts";

export type CsvKind = "user" | "drinks" | "groups";

export type ImportResult =
  | { ok: true; kind: "user"; created: boolean }
  | { ok: true; kind: "drinks"; inserted: number; duplicates: number; invalid: number }
  | { ok: true; kind: "groups"; groups: number }
  | { ok: false; reason: "unknown_format" | "not_yours" | "empty" | "invalid_profile" | "no_account" | "parse_error" | "too_big" | "barcodes" | "reports" };

export type ZipImportResult =
  | { ok: true; files: { name: string; result: ImportResult }[] }
  | { ok: false; reason: "bad_zip" | "too_big" | "nothing_to_import" };

/** An imported zip (the CSV export), checked before anything in it is unpacked. */
export const IMPORT_ZIP_LIMITS = { maxEntries: 32, maxEntryBytes: 10 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024 };

/**
 * The entries of a zip as its central directory declares them, or null if it isn't a zip we read
 * (not a zip, ZIP64, malformed). Bun.Archive unpacks every entry at once, so these sizes are
 * checked first: it refuses an entry that inflates past its declared size or whose local header
 * says otherwise, so they bound what an upload can take.
 */
export function zipDirectory(bytes: Uint8Array): { name: string; size: number }[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length;
  let end = -1;
  // The end record is the last 22 bytes, unless an archive comment (at most 64 KiB) follows it.
  for (let i = n - 22; i >= Math.max(0, n - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const offset = view.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff || offset + size > end) return null;
  const entries: { name: string; size: number }[] = [];
  let at = offset;
  for (let k = 0; k < count; k++) {
    if (at + 46 > offset + size || view.getUint32(at, true) !== 0x02014b50) return null;
    const declared = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (declared === 0xffffffff || next > offset + size) return null; // 0xffffffff: the size is in a ZIP64 field
    entries.push({ name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)), size: declared });
    at = next;
  }
  return at === offset + size ? entries : null;
}

/** Whether an upload is a zip (by its magic bytes) rather than one CSV file. */
export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));
}

export function detectKind(columns: readonly string[]): CsvKind | null {
  const has = (...c: string[]) => c.every((x) => columns.includes(x));
  if (has("userid", "nick", "weight", "gender", "height")) return "user";
  if (has("userid", "alcohol", "created")) return "drinks";
  if (has("userid", "groupid")) return "groups";
  return null;
}

/** Old exports have timestamps like 2024-05-01T18:30:00.000Z; be lenient with other ISO forms. */
function parseTime(s: string | undefined): number {
  if (!s) return NaN;
  return Date.parse(s.trim());
}

export class Importer {
  constructor(
    private readonly deps: Deps,
    private readonly accounts: Accounts,
    private readonly identities: Identities,
    private readonly bus = new ChangeBus(),
  ) {}

  /** Reads only the header, to tell which file it is (to order processing). */
  peek(text: string): CsvKind | null {
    try {
      return detectKind(parseCsvHeader(text));
    } catch {
      return null;
    }
  }

  /** Imports into the account of the sender's Telegram login (user.csv creates it if needed). */
  import(text: string, telegramUserId: number, fallbackName: string): ImportResult {
    let parsed: { columns: string[]; rows: CsvRow[] };
    try {
      parsed = parseCsv(text);
    } catch (e) {
      return { ok: false, reason: e instanceof CsvLimitError ? "too_big" : "parse_error" };
    }
    const kind = detectKind(parsed.columns);
    // barcodes.csv from our /data: those products are shared and still in the bot.
    if (!kind && parsed.columns.includes("ean") && parsed.columns.includes("abv")) return { ok: false, reason: "barcodes" };
    if (!kind && parsed.columns.includes("ean") && parsed.columns.includes("message")) return { ok: false, reason: "reports" };
    if (!kind) return { ok: false, reason: "unknown_format" };
    if (parsed.rows.length === 0) return { ok: false, reason: "empty" };

    const expected = legacyHash(telegramUserId);
    if (!parsed.rows.every((r) => r.userid?.trim().toLowerCase() === expected)) {
      return { ok: false, reason: "not_yours" };
    }

    const ref: IdentityRef = { platform: "telegram", platformUserId: telegramUserId };
    if (kind === "user") return this.importUser(parsed.rows[0]!, ref, fallbackName);
    const accountId = this.identities.accountOf(this.identities.key(ref));
    if (!accountId) return { ok: false, reason: "no_account" };
    return kind === "drinks" ? this.importDrinks(parsed.rows, accountId) : this.importGroups(parsed.rows, accountId);
  }

  /**
   * A zip of CSV files, such as this bot's /data or the site's CSV export: user.csv, drinks.csv and groups.csv are
   * imported in that order (user.csv can create the account the others need). The export's other
   * files (barcodes, calibration, product reports) can't be imported and are passed over.
   */
  async importZip(bytes: Uint8Array, telegramUserId: number, fallbackName: string): Promise<ZipImportResult> {
    const directory = zipDirectory(bytes);
    if (!directory) return { ok: false, reason: "bad_zip" };
    const limits = IMPORT_ZIP_LIMITS;
    const total = directory.reduce((sum, e) => sum + e.size, 0);
    if (directory.length > limits.maxEntries || total > limits.maxTotalBytes || directory.some((e) => e.size > limits.maxEntryBytes)) {
      return { ok: false, reason: "too_big" };
    }
    let entries: Map<string, File>;
    try {
      entries = await new Bun.Archive(bytes, { format: "zip" }).files();
    } catch {
      return { ok: false, reason: "bad_zip" };
    }
    const order: Record<CsvKind, number> = { user: 0, drinks: 1, groups: 2 };
    const csvs: { name: string; text: string; kind: CsvKind }[] = [];
    for (const [path, file] of entries) {
      const base = path.slice(path.lastIndexOf("/") + 1);
      // macOS adds __MACOSX/ and ._ files when it zips a folder again.
      if (path.startsWith("__MACOSX/") || base.startsWith("._") || !base.toLowerCase().endsWith(".csv")) continue;
      const text = await file.text();
      const kind = this.peek(text);
      if (kind) csvs.push({ name: path, text, kind });
    }
    csvs.sort((a, b) => order[a.kind] - order[b.kind]);
    const files: { name: string; result: ImportResult }[] = [];
    for (const c of csvs) {
      const result = this.import(c.text, telegramUserId, fallbackName);
      // The export always has groups.csv, often with no rows: nothing to say about it.
      if (!result.ok && result.reason === "empty") continue;
      files.push({ name: c.name, result });
    }
    return files.length ? { ok: true, files } : { ok: false, reason: "nothing_to_import" };
  }

  private importUser(row: CsvRow, ref: IdentityRef, fallbackName: string): ImportResult {
    const weight = Number(row.weight);
    const height = Number(row.height);
    const gender = (row.gender ?? "").trim().toLowerCase();
    if (!isValidWeight(weight) || !isValidHeight(height) || !isGender(gender)) {
      return { ok: false, reason: "invalid_profile" };
    }
    const created = parseTime(row.created);
    const { created: isNew } = this.accounts.register(ref, {
      // The current Telegram name wins over the exported one; it's what friends recognise.
      name: fallbackName || unescapeFormulaGuard(row.nick ?? "") || "?",
      weight,
      height,
      gender,
      createdAt: Number.isFinite(created) ? created : undefined,
    });
    return { ok: true, kind: "user", created: isNew };
  }

  private importDrinks(rows: CsvRow[], userId: string): ImportResult {
    const insert = this.deps.db.query(
      "INSERT OR IGNORE INTO drinks (user_id, alcohol_mg, description, created_at, product_id, kcal) VALUES (?, ?, ?, ?, ?, ?)",
    );
    let inserted = 0;
    let duplicates = 0;
    let invalid = 0;
    const now = this.deps.now();
    this.deps.db.transaction(() => {
      for (const r of rows) {
        const mg = Number(r.alcohol);
        const at = parseTime(r.created);
        if (!Number.isInteger(mg) || mg < 0 || mg > SINGLE_DRINK_ALCOHOL_LIMIT_MG * 2 || !Number.isFinite(at) || at > now + 60_000) {
          invalid += 1;
          continue;
        }
        const description = unescapeFormulaGuard(r.description ?? "").slice(0, 200);
        // Only exports from this bot have product_id; the original bot's don't.
        const productId = /^\d{1,10}$/.test(r.product_id ?? "") ? r.product_id! : null;
        const kcal = /^\d{1,5}$/.test(r.kcal ?? "") ? Number(r.kcal) : null; // likewise kcal
        if (insert.run(userId, mg, description, at, productId, kcal).changes > 0) inserted += 1;
        else duplicates += 1;
      }
    })();
    // Live views redraw, and a personal model is refitted on the imported drinks.
    if (inserted > 0) this.bus.emit({ accountId: userId });
    return { ok: true, kind: "drinks", inserted, duplicates, invalid };
  }

  private importGroups(rows: CsvRow[], userId: string): ImportResult {
    const insert = this.deps.db.query(
      "INSERT OR IGNORE INTO legacy_group_memberships (user_id, legacy_group_id) VALUES (?, ?)",
    );
    let groups = 0;
    this.deps.db.transaction(() => {
      for (const r of rows) {
        const gid = (r.groupid ?? "").trim().toLowerCase();
        // Only the original bot's sha256 format can be matched to a chat later.
        if (/^[0-9a-f]{64}$/.test(gid) && insert.run(userId, this.deps.crypto.legacyGroupKey(gid)).changes > 0) groups += 1;
      }
    })();
    return { ok: true, kind: "groups", groups };
  }
}
